import { Logger } from "@nestjs/common";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { normalizarCorrelacaoId } from "../common/logging/correlacao";
import { processamentoEmAndamento, registrarResultado } from "../common/metrics/metricas-processamento";
import type { UploadRecebido } from "../contratos/extrair-upload";
import { criarEnvelope } from "../mensageria/envelope";
import { idEvento } from "../mensageria/id-evento";
import type { PublicadorEventos } from "../mensageria/sns-publicador";
import type { ArmazenamentoS3, MetadadosOriginal } from "./armazenamento.s3";
import type { EmpacotadorZip } from "./empacotador-zip";
import { FalhaPermanente } from "./erros-processamento";
import type { ExtratorFrames } from "./extrator-frames";
import type { SondagemVideo } from "./sondagem-video";

export type ResultadoProcessamento = "SUCESSO" | "FALHA_PERMANENTE" | "FALHA_TRANSITORIA" | "IGNORADO";

export type ConfigProcessamento = { diretorioTrabalho: string; duracaoMaximaSegundos: number };

export type DependenciasProcessamento = {
	armazenamento: Pick<ArmazenamentoS3, "lerOriginal" | "lerZipConcluido" | "baixar" | "apagar">;
	empacotador: Pick<EmpacotadorZip, "enviar">;
	sondagem: Pick<SondagemVideo, "validar">;
	extrator: Pick<ExtratorFrames, "extrair">;
	publicador: PublicadorEventos;
	config: ConfigProcessamento;
};

type Medicao = { codigo?: string; frames?: number };

type DadosVideo = { upload: UploadRecebido; original: MetadadosOriginal; chaveZip: string; correlacaoId: string };

export const chaveZipDo = (upload: UploadRecebido): string => `zips/${upload.usuarioId}/${upload.videoId}.zip`;

/**
 * Processa um upload: valida, extrai 1 frame por segundo, envia o zip e publica o resultado.
 * Erro do vídeo vira `VideoFalhou`; erro de infraestrutura devolve FALHA_TRANSITORIA para a mensagem voltar à fila.
 */
export class ProcessarVideoUseCase {
	private readonly logger = new Logger(ProcessarVideoUseCase.name);

	constructor(private readonly dep: DependenciasProcessamento) {}

	async executar(upload: UploadRecebido, ctx: { tentativa: number }): Promise<ResultadoProcessamento> {
		const inicio = Date.now();
		const medicao: Medicao = {};
		processamentoEmAndamento.set(1);
		try {
			const resultado = await this.processar(upload, ctx, medicao, inicio);
			registrarResultado(resultado, (Date.now() - inicio) / 1000, medicao);
			return resultado;
		} finally {
			processamentoEmAndamento.set(0);
		}
	}

	private async processar(
		upload: UploadRecebido,
		ctx: { tentativa: number },
		medicao: Medicao,
		inicio: number,
	): Promise<ResultadoProcessamento> {
		const dirTrabalho = join(this.dep.config.diretorioTrabalho, upload.videoId);
		let dados: DadosVideo | undefined;
		try {
			const original = await this.dep.armazenamento.lerOriginal(upload.bucket, upload.chave);
			if (!original) {
				this.logger.log({ evento: "processamento.original_ausente", videoId: upload.videoId });
				return "IGNORADO";
			}
			dados = { upload, original, chaveZip: chaveZipDo(upload), correlacaoId: normalizarCorrelacaoId(original.correlacaoId) };

			const pronto = await this.dep.armazenamento.lerZipConcluido(upload.bucket, dados.chaveZip);
			if (pronto) {
				// Já processado numa entrega anterior: só republica, com o mesmo eventoId.
				await this.publicarProcessado(dados, pronto.quantidadeFrames, pronto.tamanhoBytes, 0);
				await this.dep.armazenamento.apagar(upload.bucket, upload.chave);
				this.logger.log({ evento: "processamento.republicado", videoId: upload.videoId });
				return "SUCESSO";
			}

			await this.dep.publicador.publicar(
				criarEnvelope(
					"ProcessamentoIniciado",
					{ videoId: upload.videoId, usuarioId: upload.usuarioId, tentativa: ctx.tentativa },
					dados.correlacaoId,
				),
			);
			this.logger.log({ evento: "processamento.iniciado", videoId: upload.videoId, tentativa: ctx.tentativa });

			const dirFrames = join(dirTrabalho, "frames");
			await mkdir(dirFrames, { recursive: true });
			const entrada = join(dirTrabalho, `entrada.${upload.extensao}`);
			await this.dep.armazenamento.baixar(upload.bucket, upload.chave, entrada);

			await this.dep.sondagem.validar(entrada, this.dep.config.duracaoMaximaSegundos);
			const { frames } = await this.dep.extrator.extrair(entrada, dirFrames);
			if (frames.length === 0) throw new FalhaPermanente("SEM_FRAMES", "Nenhum frame foi extraído do vídeo.");

			const { tamanhoBytes } = await this.dep.empacotador.enviar(upload.bucket, frames, dados.chaveZip);
			await this.publicarProcessado(dados, frames.length, tamanhoBytes, Date.now() - inicio);
			await this.dep.armazenamento.apagar(upload.bucket, upload.chave);
			this.logger.log({ evento: "processamento.concluido", videoId: upload.videoId, frames: frames.length });
			medicao.frames = frames.length;
			return "SUCESSO";
		} catch (erro) {
			if (erro instanceof FalhaPermanente && dados) {
				const resultado = await this.registrarFalha(dados, erro);
				if (resultado === "FALHA_PERMANENTE") medicao.codigo = erro.codigo;
				return resultado;
			}
			this.logger.error({ evento: "processamento.falha_transitoria", videoId: upload.videoId, erro: (erro as Error).message });
			return "FALHA_TRANSITORIA";
		} finally {
			await rm(dirTrabalho, { recursive: true, force: true });
		}
	}

	private async publicarProcessado(dados: DadosVideo, quantidadeFrames: number, tamanhoZipBytes: number, duracaoMs: number) {
		const { upload, original } = dados;
		await this.dep.publicador.publicar(
			criarEnvelope(
				"VideoProcessado",
				{
					videoId: upload.videoId,
					usuarioId: upload.usuarioId,
					chaveZip: dados.chaveZip,
					tamanhoZipBytes,
					quantidadeFrames,
					duracaoProcessamentoMs: duracaoMs,
					email: original.email,
					nome: original.nome,
					nomeArquivo: original.nomeArquivo,
				},
				dados.correlacaoId,
				idEvento(upload.videoId, "VideoProcessado"),
			),
		);
	}

	private async registrarFalha(dados: DadosVideo, falha: FalhaPermanente): Promise<ResultadoProcessamento> {
		const { upload, original } = dados;
		try {
			await this.dep.publicador.publicar(
				criarEnvelope(
					"VideoFalhou",
					{
						videoId: upload.videoId,
						usuarioId: upload.usuarioId,
						codigo: falha.codigo,
						motivo: falha.motivo,
						email: original.email,
						nome: original.nome,
						nomeArquivo: original.nomeArquivo,
					},
					dados.correlacaoId,
					idEvento(upload.videoId, "VideoFalhou"),
				),
			);
			await this.dep.armazenamento.apagar(upload.bucket, upload.chave);
		} catch (erro) {
			this.logger.error({ evento: "processamento.falha_ao_registrar", videoId: upload.videoId, erro: (erro as Error).message });
			return "FALHA_TRANSITORIA";
		}
		this.logger.warn({ evento: "processamento.falhou", videoId: upload.videoId, codigo: falha.codigo });
		return "FALHA_PERMANENTE";
	}
}
