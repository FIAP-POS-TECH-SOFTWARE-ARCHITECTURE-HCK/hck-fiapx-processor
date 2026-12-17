import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromBuffer, type Entry } from "yauzl";
import { criarClienteAws } from "../../src/common/aws/criar-cliente-aws";
import { validarEnvelope } from "../../src/contratos/contratos";
import { idEvento } from "../../src/mensageria/id-evento";
import type { ConsumidorProcessamento } from "../../src/processamento/consumidor-processamento";
import { criarConsumidor } from "../../src/processamento/processamento.module";
import { criarRecursosAws, receberUma, type RecursosAws } from "../helpers/aws-recursos";
import { gerarVideo } from "../helpers/gerar-video";
import { configurarAmbienteAws, iniciarMiniStack, type MiniStackIniciado } from "../helpers/ministack";

type Evento = { eventoId: string; tipo: string; payload: Record<string, unknown> };

const entradasDo = (zip: Buffer): Promise<string[]> =>
	new Promise((resolve, reject) => {
		fromBuffer(zip, { lazyEntries: true }, (erro, arquivo) => {
			if (erro) return reject(erro);
			const nomes: string[] = [];
			arquivo.on("entry", (entrada: Entry) => {
				nomes.push(entrada.fileName);
				arquivo.readEntry();
			});
			arquivo.on("end", () => resolve(nomes));
			arquivo.on("error", reject);
			arquivo.readEntry();
		});
	});

/** Lê eventos da fila até chegar um do tipo pedido (os anteriores ficam em `vistos`). */
async function esperarEvento(filaUrl: string, tipo: string, vistos: Evento[] = [], timeoutMs = 60_000): Promise<Evento> {
	const limite = Date.now() + timeoutMs;
	while (Date.now() < limite) {
		const mensagem = await receberUma(filaUrl, Math.max(1000, limite - Date.now()));
		if (!mensagem) break;
		const evento = JSON.parse(mensagem.Body!) as Evento;
		vistos.push(evento);
		if (evento.tipo === tipo) return evento;
	}
	throw new Error(`${tipo} não chegou; vistos: ${vistos.map((e) => e.tipo).join(", ")}`);
}

const corpoEventoS3 = async (bucket: string, chave: string, tamanho: number): Promise<string> => {
	const exemplo = JSON.parse(await readFile(join(__dirname, "..", "..", "contratos", "exemplos", "s3-object-created.json"), "utf8"));
	exemplo.Records[0].s3.bucket.name = bucket;
	exemplo.Records[0].s3.object.key = chave;
	exemplo.Records[0].s3.object.size = tamanho;
	return JSON.stringify(exemplo);
};

describe("Processamento ponta a ponta (MiniStack + ffmpeg)", () => {
	let ministack: MiniStackIniciado;
	let recursos: RecursosAws;
	let consumidor: ConsumidorProcessamento;
	let trabalho: string;
	let s3: S3Client;

	beforeAll(async () => {
		ministack = await iniciarMiniStack();
		configurarAmbienteAws(ministack.endpoint);
		recursos = await criarRecursosAws();
		trabalho = await mkdtemp(join(tmpdir(), "processor-int-"));
		s3 = criarClienteAws(S3Client);
		consumidor = criarConsumidor({
			...process.env,
			SQS_PROCESSAMENTO_URL: recursos.filas.processamento,
			SNS_TOPICO_EVENTOS_ARN: recursos.topicos.eventos,
			DIRETORIO_TRABALHO: trabalho,
		});
		consumidor.iniciar();
	});

	afterAll(async () => {
		await consumidor?.parar(5_000);
		await rm(trabalho, { recursive: true, force: true });
		await ministack?.container.stop();
	});

	/** Sobe o arquivo como o POST pré-assinado faria e entrega na fila o evento que o S3 publicaria. */
	async function enviarUpload(conteudo: Buffer) {
		const usuarioId = randomUUID();
		const videoId = randomUUID();
		const chave = `uploads/${usuarioId}/${videoId}.mp4`;
		await s3.send(
			new PutObjectCommand({
				Bucket: recursos.bucket,
				Key: chave,
				Body: conteudo,
				ContentType: "video/mp4",
				Metadata: {
					"correlacao-id": randomUUID(),
					email: "maria@exemplo.com",
					nome: encodeURIComponent("Maria Souza"),
					"nome-arquivo": encodeURIComponent("férias na praia.mp4"),
				},
			}),
		);
		await criarClienteAws(SQSClient).send(
			new SendMessageCommand({
				QueueUrl: recursos.filas.processamento,
				MessageBody: await corpoEventoS3(recursos.bucket, chave, conteudo.length),
			}),
		);
		return { usuarioId, videoId, chave };
	}

	const existe = (chave: string) =>
		s3.send(new HeadObjectCommand({ Bucket: recursos.bucket, Key: chave })).then(
			() => true,
			() => false,
		);

	it("vídeo de 3 s vira zip com 3 frames, VideoProcessado no contrato e original apagado", async () => {
		const dir = await mkdtemp(join(tmpdir(), "video-"));
		await gerarVideo(join(dir, "v.mp4"), { duracao: 3 });
		const { usuarioId, videoId, chave } = await enviarUpload(await readFile(join(dir, "v.mp4")));
		await rm(dir, { recursive: true, force: true });

		const vistos: Evento[] = [];
		const processado = await esperarEvento(recursos.filas.videoEventos, "VideoProcessado", vistos);

		expect(vistos.map((e) => e.tipo)).toContain("ProcessamentoIniciado");
		expect(validarEnvelope(processado)).toEqual({ valido: true, erros: [] });
		expect(processado.eventoId).toBe(idEvento(videoId, "VideoProcessado"));
		expect(processado.payload).toMatchObject({
			videoId,
			usuarioId,
			chaveZip: `zips/${usuarioId}/${videoId}.zip`,
			quantidadeFrames: 3,
			nome: "Maria Souza",
			nomeArquivo: "férias na praia.mp4",
		});

		const zip = await s3.send(new GetObjectCommand({ Bucket: recursos.bucket, Key: `zips/${usuarioId}/${videoId}.zip` }));
		expect(zip.Metadata?.["quantidade-frames"]).toBe("3");
		const conteudoZip = Buffer.from(await zip.Body!.transformToByteArray());
		expect(await entradasDo(conteudoZip)).toEqual(["frame_0001.png", "frame_0002.png", "frame_0003.png"]);
		expect(processado.payload.tamanhoZipBytes).toBe(conteudoZip.length);
		expect(await existe(chave)).toBe(false);
	});

	it("arquivo que não é vídeo vira VideoFalhou FORMATO_INVALIDO e o original é apagado", async () => {
		const { videoId, chave } = await enviarUpload(Buffer.from("%PDF-1.4 documento renomeado para .mp4"));

		const falhou = await esperarEvento(recursos.filas.videoEventos, "VideoFalhou");

		expect(validarEnvelope(falhou)).toEqual({ valido: true, erros: [] });
		expect(falhou.eventoId).toBe(idEvento(videoId, "VideoFalhou"));
		expect(falhou.payload).toMatchObject({ videoId, codigo: "FORMATO_INVALIDO" });
		expect(await existe(chave)).toBe(false);
	});

	it("reentrega depois de pronto não reprocessa: republica o mesmo VideoProcessado", async () => {
		const usuarioId = randomUUID();
		const videoId = randomUUID();
		const chave = `uploads/${usuarioId}/${videoId}.mp4`;
		await s3.send(
			new PutObjectCommand({
				Bucket: recursos.bucket,
				Key: chave,
				Body: Buffer.from("original que não será lido"),
				Metadata: { "correlacao-id": randomUUID(), email: "maria@exemplo.com", nome: "Maria", "nome-arquivo": "a.mp4" },
			}),
		);
		await s3.send(
			new PutObjectCommand({
				Bucket: recursos.bucket,
				Key: `zips/${usuarioId}/${videoId}.zip`,
				Body: Buffer.from("zip pronto"),
				Metadata: { "quantidade-frames": "7" },
			}),
		);
		await criarClienteAws(SQSClient).send(
			new SendMessageCommand({ QueueUrl: recursos.filas.processamento, MessageBody: await corpoEventoS3(recursos.bucket, chave, 26) }),
		);

		const vistos: Evento[] = [];
		const processado = await esperarEvento(recursos.filas.videoEventos, "VideoProcessado", vistos);

		expect(vistos.map((e) => e.tipo)).not.toContain("ProcessamentoIniciado");
		expect(processado.eventoId).toBe(idEvento(videoId, "VideoProcessado"));
		expect(processado.payload).toMatchObject({ quantidadeFrames: 7, tamanhoZipBytes: 10 });
	});
});
