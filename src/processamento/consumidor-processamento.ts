import {
	ChangeMessageVisibilityCommand,
	DeleteMessageCommand,
	type Message,
	ReceiveMessageCommand,
	type SQSClient,
} from "@aws-sdk/client-sqs";
import { Logger } from "@nestjs/common";
import { setTimeout as esperar } from "node:timers/promises";
import { ChaveUploadInvalida, type EventoS3, ehEventoDeTesteS3, extrairUpload } from "../contratos/extrair-upload";
import type { HeartbeatVisibilidade, OpcoesHeartbeat } from "./heartbeat-visibilidade";
import type { ProcessarVideoUseCase, ResultadoProcessamento } from "./processar-video.use-case";

export type OpcoesConsumidor = {
	heartbeat: OpcoesHeartbeat;
	/** Visibilidade após falha transitória: a próxima tentativa vem rápido, e o redrive leva à DLQ na 3ª. */
	visibilidadeRetentativaSegundos: number;
	esperaAposErroMs: number;
	esperaLongaSegundos: number;
};

export const OPCOES_PADRAO: OpcoesConsumidor = {
	heartbeat: { intervaloMs: 60_000, extensaoSegundos: 300 },
	visibilidadeRetentativaSegundos: 30,
	esperaAposErroMs: 5_000,
	esperaLongaSegundos: 20,
};

/**
 * Lê a fila de processamento uma mensagem por vez (um vídeo por pod) e decide o destino dela:
 * apaga em sucesso ou falha permanente, encurta a visibilidade em falha transitória.
 */
export class ConsumidorProcessamento {
	private readonly logger = new Logger(ConsumidorProcessamento.name);
	private ativo = false;
	private abortador = new AbortController();
	private laco?: Promise<void>;
	private mensagemAtual?: Message;

	constructor(
		private readonly sqs: SQSClient,
		private readonly filaUrl: string,
		private readonly processar: Pick<ProcessarVideoUseCase, "executar">,
		private readonly heartbeat: Pick<HeartbeatVisibilidade, "iniciar">,
		private readonly opcoes: OpcoesConsumidor = OPCOES_PADRAO,
	) {}

	iniciar(): void {
		if (this.ativo) return;
		this.ativo = true;
		this.abortador = new AbortController();
		this.laco = this.executar();
	}

	/**
	 * Para de buscar mensagens e espera o vídeo atual até `esperaMaximaMs`. Se não der tempo, devolve a
	 * mensagem à fila na hora (visibilidade 0) para outro pod refazer.
	 */
	async parar(esperaMaximaMs: number): Promise<void> {
		this.ativo = false;
		this.abortador.abort();
		const laco = this.laco;
		if (!laco) return;
		const prazo = new AbortController();
		const terminou = await Promise.race([
			laco.then(() => true),
			esperar(esperaMaximaMs, false, { signal: prazo.signal }).catch(() => false),
		]);
		prazo.abort();
		const pendente = this.mensagemAtual;
		if (!terminou && pendente) {
			this.logger.warn({ evento: "fila.devolvida_no_desligamento", mensagemId: pendente.MessageId });
			await this.mudarVisibilidade(pendente, 0);
		}
	}

	private async executar(): Promise<void> {
		while (this.ativo) {
			try {
				const { Messages } = await this.sqs.send(
					new ReceiveMessageCommand({
						QueueUrl: this.filaUrl,
						MaxNumberOfMessages: 1,
						WaitTimeSeconds: this.opcoes.esperaLongaSegundos,
						MessageSystemAttributeNames: ["ApproximateReceiveCount"],
					}),
					{ abortSignal: this.abortador.signal },
				);
				const mensagem = Messages?.[0];
				if (mensagem) await this.tratar(mensagem);
			} catch (erro) {
				if (!this.ativo) break;
				this.logger.error({ evento: "fila.falha_recebimento", erro: (erro as Error).message });
				await esperar(this.opcoes.esperaAposErroMs, undefined, { signal: this.abortador.signal }).catch(() => undefined);
			}
		}
	}

	private async tratar(mensagem: Message): Promise<void> {
		this.mensagemAtual = mensagem;
		try {
			const resultados = await this.processarMensagem(mensagem);
			if (resultados.includes("FALHA_TRANSITORIA")) {
				await this.mudarVisibilidade(mensagem, this.opcoes.visibilidadeRetentativaSegundos);
			} else {
				await this.apagar(mensagem);
			}
		} finally {
			this.mensagemAtual = undefined;
		}
	}

	private async processarMensagem(mensagem: Message): Promise<ResultadoProcessamento[]> {
		let evento: EventoS3;
		try {
			evento = JSON.parse(mensagem.Body ?? "") as EventoS3;
		} catch {
			this.logger.error({ evento: "fila.corpo_invalido", mensagemId: mensagem.MessageId });
			return ["IGNORADO"];
		}
		if (ehEventoDeTesteS3(evento)) return ["IGNORADO"];

		let uploads;
		try {
			uploads = extrairUpload(evento);
		} catch (erro) {
			if (!(erro instanceof ChaveUploadInvalida)) throw erro;
			this.logger.error({ evento: "fila.chave_invalida", mensagemId: mensagem.MessageId });
			return ["IGNORADO"];
		}

		const tentativa = Number(mensagem.Attributes?.ApproximateReceiveCount ?? 1) || 1;
		const batimento = this.heartbeat.iniciar(this.filaUrl, mensagem.ReceiptHandle ?? "", this.opcoes.heartbeat);
		try {
			const resultados: ResultadoProcessamento[] = [];
			for (const upload of uploads) resultados.push(await this.processar.executar(upload, { tentativa }));
			return resultados;
		} finally {
			batimento.parar();
		}
	}

	private async apagar(mensagem: Message): Promise<void> {
		await this.sqs
			.send(new DeleteMessageCommand({ QueueUrl: this.filaUrl, ReceiptHandle: mensagem.ReceiptHandle }))
			.catch((erro: Error) => this.logger.error({ evento: "fila.falha_apagar", erro: erro.message }));
	}

	private async mudarVisibilidade(mensagem: Message, segundos: number): Promise<void> {
		await this.sqs
			.send(
				new ChangeMessageVisibilityCommand({
					QueueUrl: this.filaUrl,
					ReceiptHandle: mensagem.ReceiptHandle,
					VisibilityTimeout: segundos,
				}),
			)
			.catch((erro: Error) => this.logger.error({ evento: "fila.falha_visibilidade", erro: erro.message }));
	}
}
