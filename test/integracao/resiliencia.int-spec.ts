import { DeleteTopicCommand, SNSClient } from "@aws-sdk/client-sns";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { SendMessageCommand, SetQueueAttributesCommand, SQSClient } from "@aws-sdk/client-sqs";
import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromBuffer } from "yauzl";
import { criarClienteAws } from "../../src/common/aws/criar-cliente-aws";
import { criarConsumidor } from "../../src/processamento/processamento.module";
import { criarRecursosAws, receberUma } from "../helpers/aws-recursos";
import { gerarVideo } from "../helpers/gerar-video";
import { configurarAmbienteAws, iniciarMiniStack, type MiniStackIniciado } from "../helpers/ministack";

const RAIZ = join(__dirname, "..", "..");

const contarEntradas = (zip: Buffer): Promise<number> =>
	new Promise((resolve, reject) => {
		fromBuffer(zip, { lazyEntries: true }, (erro, arquivo) => {
			if (erro) return reject(erro);
			let total = 0;
			arquivo.on("entry", () => {
				total++;
				arquivo.readEntry();
			});
			arquivo.on("end", () => resolve(total));
			arquivo.on("error", reject);
			arquivo.readEntry();
		});
	});

/** Sobe o processor de verdade (src/main.ts) num processo filho, com o ambiente dado. */
function iniciarProcessor(env: Record<string, string>): {
	filho: ChildProcess;
	esperarLog(trecho: string, timeoutMs: number): Promise<void>;
} {
	const filho = spawn(process.execPath, ["-r", "ts-node/register", "src/main.ts"], {
		cwd: RAIZ,
		env: { ...process.env, TS_NODE_TRANSPILE_ONLY: "true", PORT: "0", LOG_LEVEL: "info", ...env },
		stdio: ["ignore", "pipe", "pipe"],
	});
	let saida = "";
	const ouvintes: (() => void)[] = [];
	const acumular = (pedaco: Buffer) => {
		saida += pedaco.toString("utf8");
		ouvintes.forEach((ouvinte) => ouvinte());
	};
	filho.stdout.on("data", acumular);
	filho.stderr.on("data", acumular);
	return {
		filho,
		esperarLog: (trecho, timeoutMs) =>
			new Promise((resolve, reject) => {
				const timer = setTimeout(() => reject(new Error(`"${trecho}" não apareceu no log:\n${saida.slice(-2000)}`)), timeoutMs);
				const conferir = () => {
					if (saida.includes(trecho)) {
						clearTimeout(timer);
						resolve();
					}
				};
				ouvintes.push(conferir);
				conferir();
			}),
	};
}

const encerrar = (filho: ChildProcess, sinal: NodeJS.Signals) =>
	new Promise<void>((resolve) => {
		if (filho.exitCode !== null || filho.signalCode !== null) return resolve();
		filho.once("exit", () => resolve());
		filho.kill(sinal);
	});

describe("Resiliência do processor (MiniStack)", () => {
	let ministack: MiniStackIniciado;
	let s3: S3Client;
	const filhos: ChildProcess[] = [];
	const pastas: string[] = [];

	beforeAll(async () => {
		ministack = await iniciarMiniStack();
		configurarAmbienteAws(ministack.endpoint);
		s3 = criarClienteAws(S3Client);
	});

	afterAll(async () => {
		await Promise.all(filhos.map((filho) => encerrar(filho, "SIGKILL")));
		await Promise.all(pastas.map((pasta) => rm(pasta, { recursive: true, force: true })));
		await ministack?.container.stop();
	});

	const novaPasta = async (prefixo: string) => {
		const pasta = await mkdtemp(join(tmpdir(), prefixo));
		pastas.push(pasta);
		return pasta;
	};

	async function enviarUpload(bucket: string, fila: string, conteudo: Buffer) {
		const usuarioId = randomUUID();
		const videoId = randomUUID();
		const chave = `uploads/${usuarioId}/${videoId}.mp4`;
		await s3.send(
			new PutObjectCommand({
				Bucket: bucket,
				Key: chave,
				Body: conteudo,
				Metadata: { "correlacao-id": randomUUID(), email: "maria@exemplo.com", nome: "Maria", "nome-arquivo": "video.mp4" },
			}),
		);
		const exemplo = JSON.parse(await readFile(join(RAIZ, "contratos", "exemplos", "s3-object-created.json"), "utf8"));
		exemplo.Records[0].s3.bucket.name = bucket;
		exemplo.Records[0].s3.object.key = chave;
		await criarClienteAws(SQSClient).send(new SendMessageCommand({ QueueUrl: fila, MessageBody: JSON.stringify(exemplo) }));
		return { usuarioId, videoId, chave, chaveZip: `zips/${usuarioId}/${videoId}.zip` };
	}

	it("pod morto no meio: nenhum zip parcial fica visível e o próximo processo refaz do zero", async () => {
		const recursos = await criarRecursosAws("resiliencia");
		// Visibilidade curta para a mensagem do processo morto voltar logo.
		await criarClienteAws(SQSClient).send(
			new SetQueueAttributesCommand({ QueueUrl: recursos.filas.processamento, Attributes: { VisibilityTimeout: "5" } }),
		);
		const pastaVideo = await novaPasta("video-");
		await gerarVideo(join(pastaVideo, "v.mp4"), { duracao: 20, tamanho: "1280x720", taxa: 30 });
		const { chaveZip } = await enviarUpload(recursos.bucket, recursos.filas.processamento, await readFile(join(pastaVideo, "v.mp4")));
		const ambiente = {
			AWS_ENDPOINT_URL: ministack.endpoint,
			SQS_PROCESSAMENTO_URL: recursos.filas.processamento,
			SNS_TOPICO_EVENTOS_ARN: recursos.topicos.eventos,
			HEARTBEAT_INTERVALO_MS: "1000",
			HEARTBEAT_EXTENSAO_SEGUNDOS: "5",
		};

		const primeiro = iniciarProcessor({ ...ambiente, DIRETORIO_TRABALHO: await novaPasta("trabalho-1-") });
		filhos.push(primeiro.filho);
		await primeiro.esperarLog("processamento.iniciado", 90_000);
		await encerrar(primeiro.filho, "SIGKILL");

		const zipVisivel = await s3.send(new HeadObjectCommand({ Bucket: recursos.bucket, Key: chaveZip })).then(
			() => true,
			() => false,
		);
		expect(zipVisivel).toBe(false);

		const segundo = iniciarProcessor({ ...ambiente, DIRETORIO_TRABALHO: await novaPasta("trabalho-2-") });
		filhos.push(segundo.filho);
		await segundo.esperarLog("processamento.concluido", 120_000);

		const zip = await s3.send(new GetObjectCommand({ Bucket: recursos.bucket, Key: chaveZip }));
		expect(zip.Metadata?.["quantidade-frames"]).toBe("20");
		expect(await contarEntradas(Buffer.from(await zip.Body!.transformToByteArray()))).toBe(20);
		await encerrar(segundo.filho, "SIGTERM");
	});

	it("erro transitório repetido: na 3ª entrega a mensagem vai para a DLQ", async () => {
		const recursos = await criarRecursosAws("dlq");
		// Sem o tópico de eventos, toda publicação falha: erro de infraestrutura, não do vídeo.
		await criarClienteAws(SNSClient).send(new DeleteTopicCommand({ TopicArn: recursos.topicos.eventos }));
		const consumidor = criarConsumidor({
			...process.env,
			SQS_PROCESSAMENTO_URL: recursos.filas.processamento,
			SNS_TOPICO_EVENTOS_ARN: recursos.topicos.eventos,
			DIRETORIO_TRABALHO: await novaPasta("trabalho-dlq-"),
			VISIBILIDADE_RETENTATIVA_SEGUNDOS: "1",
		});
		const { chave } = await enviarUpload(recursos.bucket, recursos.filas.processamento, Buffer.from("conteúdo"));

		consumidor.iniciar();
		try {
			const naDlq = await receberUma(recursos.filas.processamentoDlq, 90_000);

			expect(naDlq).toBeDefined();
			expect(JSON.parse(naDlq!.Body!).Records[0].s3.object.key).toBe(chave);
		} finally {
			await consumidor.parar(5_000);
		}
	});
});
