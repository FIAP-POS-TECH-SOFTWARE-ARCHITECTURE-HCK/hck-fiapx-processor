import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { defineFeature, loadFeature } from "jest-cucumber";
import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromBuffer, type Entry } from "yauzl";
import type { UploadRecebido } from "../../../src/contratos/extrair-upload";
import type { EnvelopeEvento } from "../../../src/mensageria/envelope";
import type { MetadadosOriginal, ZipConcluido } from "../../../src/processamento/armazenamento.s3";
import { EmpacotadorZip } from "../../../src/processamento/empacotador-zip";
import { executarComando } from "../../../src/processamento/executar-comando";
import { ExtratorFrames } from "../../../src/processamento/extrator-frames";
import { ProcessarVideoUseCase, type ResultadoProcessamento } from "../../../src/processamento/processar-video.use-case";
import { SondagemVideo } from "../../../src/processamento/sondagem-video";
import { gerarVideo } from "../../helpers/gerar-video";

jest.setTimeout(60_000);

const funcionalidade = loadFeature(join(__dirname, "..", "features", "processamento.feature"));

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

/** Bucket em memória: o original vem de um arquivo local, o zip é capturado do upload. */
class MundoProcessamento {
	dir = "";
	origem = "";
	upload!: UploadRecebido;
	originalExiste = true;
	zip?: { corpo: Buffer; quantidadeFrames: number };
	eventos: EnvelopeEvento[] = [];
	execucoesFfmpeg = 0;
	resultado?: ResultadoProcessamento;

	async preparar(): Promise<void> {
		this.dir = await mkdtemp(join(tmpdir(), "bdd-processamento-"));
		const usuarioId = randomUUID();
		const videoId = randomUUID();
		this.upload = {
			bucket: "bucket",
			chave: `uploads/${usuarioId}/${videoId}.mp4`,
			usuarioId,
			videoId,
			extensao: "mp4",
			tamanhoBytes: 1,
		};
		this.origem = join(this.dir, "origem.mp4");
	}

	casoDeUso(): ProcessarVideoUseCase {
		const s3 = new S3Client({ region: "us-east-1" });
		jest.spyOn(s3, "send").mockImplementation((async (comando: PutObjectCommand) => {
			this.zip = {
				corpo: Buffer.from(comando.input.Body as Uint8Array),
				quantidadeFrames: Number(comando.input.Metadata?.["quantidade-frames"]),
			};
			return {};
		}) as never);
		const contarFfmpeg: typeof executarComando = (programa, argumentos) => {
			this.execucoesFfmpeg++;
			return executarComando(programa, argumentos);
		};
		const original: MetadadosOriginal = {
			email: "maria@exemplo.com",
			nome: "Maria Souza",
			nomeArquivo: "férias.mp4",
			correlacaoId: randomUUID(),
		};
		return new ProcessarVideoUseCase({
			armazenamento: {
				lerOriginal: async () => (this.originalExiste ? original : null),
				lerZipConcluido: async (): Promise<ZipConcluido | null> =>
					this.zip ? { quantidadeFrames: this.zip.quantidadeFrames, tamanhoBytes: this.zip.corpo.length } : null,
				baixar: async (_bucket, _chave, destino) => copyFile(this.origem, destino),
				apagar: async () => {
					this.originalExiste = false;
				},
			},
			empacotador: new EmpacotadorZip(s3),
			sondagem: new SondagemVideo(),
			extrator: new ExtratorFrames(contarFfmpeg),
			publicador: { publicar: async (evento) => void this.eventos.push(evento) },
			config: { diretorioTrabalho: join(this.dir, "trabalho"), duracaoMaximaSegundos: 1800 },
		});
	}

	async processar(): Promise<void> {
		this.resultado = await this.casoDeUso().executar(this.upload, { tentativa: 1 });
	}

	doTipo(tipo: string): EnvelopeEvento[] {
		return this.eventos.filter((evento) => evento.tipo === tipo);
	}
}

defineFeature(funcionalidade, (cenario) => {
	let mundo: MundoProcessamento;

	beforeEach(async () => {
		mundo = new MundoProcessamento();
		await mundo.preparar();
	});

	afterEach(async () => {
		await rm(mundo.dir, { recursive: true, force: true });
	});

	const videoEnviado = (dado: (padrao: RegExp, passo: (...args: string[]) => Promise<void>) => void) =>
		dado(/^um vídeo de (\d+) segundos enviado pelo usuário$/, async (segundos) => {
			await gerarVideo(mundo.origem, { duracao: Number(segundos) });
		});

	cenario("Vídeo válido vira zip com 1 frame por segundo", ({ given, when, then, and }) => {
		videoEnviado(given);

		when("o worker processa o upload", () => mundo.processar());

		then(/^o zip tem os frames "(.*)"$/, async (lista: string) => {
			expect(mundo.resultado).toBe("SUCESSO");
			expect(await entradasDo(mundo.zip!.corpo)).toEqual(lista.split(", "));
		});

		and(/^o evento "(.*)" é publicado com (\d+) frames$/, (tipo: string, frames: string) => {
			expect(mundo.doTipo(tipo)).toHaveLength(1);
			expect(mundo.doTipo(tipo)[0].payload).toMatchObject({
				quantidadeFrames: Number(frames),
				tamanhoZipBytes: mundo.zip!.corpo.length,
			});
		});

		and("o vídeo original é apagado", () => {
			expect(mundo.originalExiste).toBe(false);
		});
	});

	cenario("Arquivo que não é vídeo falha com aviso", ({ given, when, then, and }) => {
		given(/^um documento renomeado para "(.*)" enviado pelo usuário$/, async () => {
			await writeFile(mundo.origem, "%PDF-1.4 relatório trimestral");
		});

		when("o worker processa o upload", () => mundo.processar());

		then("nenhum zip é gerado", () => {
			expect(mundo.zip).toBeUndefined();
			expect(mundo.execucoesFfmpeg).toBe(0);
		});

		and(/^o evento "(.*)" é publicado com o código "(.*)"$/, (tipo: string, codigo: string) => {
			expect(mundo.resultado).toBe("FALHA_PERMANENTE");
			expect(mundo.doTipo(tipo)[0].payload).toMatchObject({ codigo });
		});

		and("o vídeo original é apagado", () => {
			expect(mundo.originalExiste).toBe(false);
		});
	});

	cenario("Reentrega depois de pronto não reprocessa", ({ given, and, when, then }) => {
		let execucoesAntes = 0;

		videoEnviado(given);

		and("o worker já processou o upload", async () => {
			await mundo.processar();
			execucoesAntes = mundo.execucoesFfmpeg;
			// O processo caiu entre o upload do zip e o fim: a mensagem volta e o original ainda está lá.
			mundo.originalExiste = true;
		});

		when("a mesma mensagem é entregue de novo", () => mundo.processar());

		then("o ffmpeg não roda de novo", () => {
			expect(mundo.execucoesFfmpeg).toBe(execucoesAntes);
		});

		and(/^o evento "(.*)" é publicado de novo com o mesmo id$/, (tipo: string) => {
			const publicados = mundo.doTipo(tipo);
			expect(publicados).toHaveLength(2);
			expect(publicados[1].eventoId).toBe(publicados[0].eventoId);
			expect(mundo.doTipo("ProcessamentoIniciado")).toHaveLength(1);
		});
	});
});
