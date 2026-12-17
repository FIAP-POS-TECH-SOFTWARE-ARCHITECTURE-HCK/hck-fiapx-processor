import {
	ChangeMessageVisibilityCommand,
	DeleteMessageCommand,
	type Message,
	ReceiveMessageCommand,
	SQSClient,
} from "@aws-sdk/client-sqs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ConsumidorProcessamento, OPCOES_PADRAO } from "./consumidor-processamento";
import type { ResultadoProcessamento } from "./processar-video.use-case";

const FILA = "http://localhost:4566/000000000000/hck-fiapx-processamento-local";
const exemplo = (nome: string) => readFileSync(join(__dirname, "..", "..", "contratos", "exemplos", nome), "utf8");

type Pendente = { resolver: (valor: ResultadoProcessamento) => void };

/** SQS falso: entrega as mensagens da lista uma a uma e depois fica em long polling até ser abortado. */
function criarSqs(mensagens: Message[]) {
	const sqs = new SQSClient({ region: "us-east-1" });
	const comandos: { nome: string; input: Record<string, unknown> }[] = [];
	jest.spyOn(sqs, "send").mockImplementation((async (
		comando: { input: Record<string, unknown> },
		opcoes?: { abortSignal?: AbortSignal },
	) => {
		comandos.push({ nome: comando.constructor.name, input: comando.input });
		if (comando instanceof ReceiveMessageCommand) {
			const proxima = mensagens.shift();
			if (proxima) return { Messages: [proxima] };
			return new Promise((_, rejeitar) => opcoes?.abortSignal?.addEventListener("abort", () => rejeitar(new Error("abortado"))));
		}
		return {};
	}) as never);
	return { sqs, comandos };
}

const mensagem = (corpo: string, recebimentos = "1"): Message => ({
	MessageId: "m1",
	ReceiptHandle: "rh-1",
	Body: corpo,
	Attributes: { ApproximateReceiveCount: recebimentos },
});

const esperarAte = async (condicao: () => boolean) => {
	for (let i = 0; i < 200 && !condicao(); i++) await new Promise((r) => setTimeout(r, 5));
	expect(condicao()).toBe(true);
};

function montar(mensagens: Message[], resultado: ResultadoProcessamento | (() => Promise<ResultadoProcessamento>)) {
	const { sqs, comandos } = criarSqs(mensagens);
	const executar = jest.fn(typeof resultado === "function" ? resultado : async () => resultado);
	const parar = jest.fn();
	const heartbeat = { iniciar: jest.fn().mockReturnValue({ parar }) };
	const consumidor = new ConsumidorProcessamento(sqs, FILA, { executar }, heartbeat, { ...OPCOES_PADRAO, esperaAposErroMs: 1 });
	const nomes = () => comandos.map((c) => c.nome);
	return { consumidor, comandos, nomes, executar, heartbeat, parar };
}

describe("ConsumidorProcessamento", () => {
	it("recebe 1 mensagem por vez, com long polling e a contagem de recebimentos", async () => {
		const { consumidor, comandos } = montar([], "SUCESSO");

		consumidor.iniciar();
		await esperarAte(() => comandos.length > 0);
		await consumidor.parar(1000);

		expect(comandos[0].input).toMatchObject({
			QueueUrl: FILA,
			MaxNumberOfMessages: 1,
			WaitTimeSeconds: 20,
			MessageSystemAttributeNames: ["ApproximateReceiveCount"],
		});
	});

	it.each<ResultadoProcessamento>(["SUCESSO", "FALHA_PERMANENTE", "IGNORADO"])("%s apaga a mensagem", async (resultado) => {
		const { consumidor, comandos, nomes, executar, heartbeat, parar } = montar(
			[mensagem(exemplo("s3-object-created.json"), "2")],
			resultado,
		);

		consumidor.iniciar();
		await esperarAte(() => nomes().includes(DeleteMessageCommand.name));
		await consumidor.parar(1000);

		expect(executar).toHaveBeenCalledWith(expect.objectContaining({ videoId: "7d9e4b2c-1f3a-4e5b-8c6d-2b3c4d5e6f70" }), {
			tentativa: 2,
		});
		expect(heartbeat.iniciar).toHaveBeenCalledWith(FILA, "rh-1", OPCOES_PADRAO.heartbeat);
		expect(parar).toHaveBeenCalled();
		expect(comandos.find((c) => c.nome === DeleteMessageCommand.name)?.input).toEqual({ QueueUrl: FILA, ReceiptHandle: "rh-1" });
	});

	it("FALHA_TRANSITORIA encurta a visibilidade para 30 s e não apaga", async () => {
		const { consumidor, comandos, nomes } = montar([mensagem(exemplo("s3-object-created.json"))], "FALHA_TRANSITORIA");

		consumidor.iniciar();
		await esperarAte(() => nomes().includes(ChangeMessageVisibilityCommand.name));
		await consumidor.parar(1000);

		expect(nomes()).not.toContain(DeleteMessageCommand.name);
		expect(comandos.find((c) => c.nome === ChangeMessageVisibilityCommand.name)?.input).toEqual({
			QueueUrl: FILA,
			ReceiptHandle: "rh-1",
			VisibilityTimeout: 30,
		});
	});

	it("s3:TestEvent é apagado sem processar", async () => {
		const { consumidor, nomes, executar } = montar([mensagem(exemplo("s3-test-event.json"))], "SUCESSO");

		consumidor.iniciar();
		await esperarAte(() => nomes().includes(DeleteMessageCommand.name));
		await consumidor.parar(1000);

		expect(executar).not.toHaveBeenCalled();
	});

	it.each([
		["corpo que não é JSON", "{lixo"],
		["chave fora do padrão", exemplo("s3-object-created.json").replace(/uploads\/[^"]+/, "uploads/x/y.txt")],
	])("%s é apagado sem processar", async (_, corpo) => {
		const { consumidor, nomes, executar } = montar([mensagem(corpo)], "SUCESSO");

		consumidor.iniciar();
		await esperarAte(() => nomes().includes(DeleteMessageCommand.name));
		await consumidor.parar(1000);

		expect(executar).not.toHaveBeenCalled();
	});

	it("SIGTERM durante o trabalho: não busca outra mensagem e termina quando o vídeo termina", async () => {
		const pendente: Partial<Pendente> = {};
		const { consumidor, nomes } = montar(
			[mensagem(exemplo("s3-object-created.json")), mensagem(exemplo("s3-object-created.json"))],
			() => new Promise<ResultadoProcessamento>((resolver) => (pendente.resolver = resolver)),
		);

		consumidor.iniciar();
		await esperarAte(() => pendente.resolver !== undefined);
		let parou = false;
		const parada = consumidor.parar(10_000).then(() => (parou = true));
		await new Promise((r) => setTimeout(r, 20));
		expect(parou).toBe(false);

		pendente.resolver!("SUCESSO");
		await parada;

		expect(nomes().filter((n) => n === ReceiveMessageCommand.name)).toHaveLength(1);
		expect(nomes()).toContain(DeleteMessageCommand.name);
	});

	it("se o vídeo não termina no prazo do desligamento, devolve a mensagem com visibilidade 0", async () => {
		const { consumidor, comandos, executar } = montar(
			[mensagem(exemplo("s3-object-created.json"))],
			() => new Promise<ResultadoProcessamento>(() => undefined),
		);

		consumidor.iniciar();
		await esperarAte(() => executar.mock.calls.length > 0);
		await consumidor.parar(20);

		expect(comandos.find((c) => c.nome === ChangeMessageVisibilityCommand.name)?.input).toMatchObject({ VisibilityTimeout: 0 });
	});

	it("parar sem ter iniciado não faz nada", async () => {
		const { consumidor, comandos } = montar([], "SUCESSO");

		await consumidor.parar(10);

		expect(comandos).toHaveLength(0);
	});

	it("erro ao receber é registrado e o laço continua", async () => {
		const { sqs, comandos } = criarSqs([]);
		const send = jest.spyOn(sqs, "send");
		const original = send.getMockImplementation()!;
		send.mockImplementationOnce((async () => {
			throw new Error("rede");
		}) as never);
		send.mockImplementation(original);
		const consumidor = new ConsumidorProcessamento(
			sqs,
			FILA,
			{ executar: jest.fn() },
			{ iniciar: jest.fn() },
			{ ...OPCOES_PADRAO, esperaAposErroMs: 1 },
		);

		consumidor.iniciar();
		consumidor.iniciar();
		await esperarAte(() => comandos.length >= 1 && send.mock.calls.length >= 2);
		await consumidor.parar(1000);
	});

	it("falha ao apagar ou mudar visibilidade só é registrada", async () => {
		const { sqs } = criarSqs([mensagem(exemplo("s3-object-created.json"))]);
		const send = jest.spyOn(sqs, "send");
		const original = send.getMockImplementation()!;
		send.mockImplementation((async (comando: unknown, opcoes: unknown) => {
			if (comando instanceof DeleteMessageCommand) throw new Error("sem permissão");
			return (original as (c: unknown, o: unknown) => Promise<unknown>)(comando, opcoes);
		}) as never);
		const executar = jest.fn().mockResolvedValue("SUCESSO");
		const consumidor = new ConsumidorProcessamento(sqs, FILA, { executar }, { iniciar: () => ({ parar: jest.fn() }) });

		consumidor.iniciar();
		await esperarAte(() => send.mock.calls.some(([c]) => c instanceof DeleteMessageCommand));
		await consumidor.parar(1000);
	});
});
