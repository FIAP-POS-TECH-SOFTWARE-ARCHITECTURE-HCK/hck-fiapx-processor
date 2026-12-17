import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gerarVideo } from "../../test/helpers/gerar-video";
import { FalhaPermanente, FalhaTransitoria } from "./erros-processamento";
import { SondagemVideo } from "./sondagem-video";

describe("SondagemVideo (ffprobe real)", () => {
	jest.setTimeout(30_000);

	let dir: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "sondagem-"));
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	it("vídeo de 3 s: tem vídeo e dura cerca de 3 s", async () => {
		const entrada = join(dir, "entrada.mp4");
		await gerarVideo(entrada, { duracao: 3 });

		const info = await new SondagemVideo().validar(entrada, 1800);

		expect(info.temVideo).toBe(true);
		expect(info.duracaoSegundos).toBeCloseTo(3, 0);
	});

	it("texto renomeado para .mp4 é FORMATO_INVALIDO", async () => {
		const entrada = join(dir, "documento.mp4");
		await writeFile(entrada, "%PDF-1.4 isto é um documento renomeado");

		const erro = (await new SondagemVideo().validar(entrada, 1800).catch((e: unknown) => e)) as FalhaPermanente;

		expect(erro).toBeInstanceOf(FalhaPermanente);
		expect(erro.codigo).toBe("FORMATO_INVALIDO");
	});
});

describe("SondagemVideo (ffprobe simulado)", () => {
	const saida = (objeto: unknown) => jest.fn().mockResolvedValue({ codigo: 0, stdout: JSON.stringify(objeto), stderr: "" });

	it("passa os argumentos exatos, em array", async () => {
		const executar = saida({ streams: [{ codec_type: "video" }], format: { duration: "2.0" } });

		await new SondagemVideo(executar, "ffprobe").sondar("/trabalho/v/entrada.mp4");

		expect(executar).toHaveBeenCalledWith("ffprobe", [
			"-v",
			"error",
			"-select_streams",
			"v:0",
			"-show_entries",
			"stream=codec_type:format=duration",
			"-of",
			"json",
			"/trabalho/v/entrada.mp4",
		]);
	});

	it("duração acima do máximo é VIDEO_MUITO_LONGO", async () => {
		const executar = saida({ streams: [{ codec_type: "video" }], format: { duration: "1801.2" } });

		const erro = (await new SondagemVideo(executar).validar("a.mp4", 1800).catch((e: unknown) => e)) as FalhaPermanente;

		expect(erro.codigo).toBe("VIDEO_MUITO_LONGO");
		expect(erro.motivo).toBe("O vídeo tem 1802 s; o máximo aceito é 1800 s.");
	});

	it("só áudio (sem stream de vídeo) é FORMATO_INVALIDO", async () => {
		const executar = saida({ streams: [], format: { duration: "10" } });

		await expect(new SondagemVideo(executar).validar("a.mp3.mp4", 1800)).rejects.toMatchObject({ codigo: "FORMATO_INVALIDO" });
	});

	it("saída que não é JSON conta como não vídeo", async () => {
		const executar = jest.fn().mockResolvedValue({ codigo: 0, stdout: "lixo", stderr: "" });

		expect(await new SondagemVideo(executar).sondar("a.mp4")).toEqual({ temVideo: false, duracaoSegundos: 0 });
	});

	it("duração ausente vira 0", async () => {
		const executar = saida({ streams: [{ codec_type: "video" }] });

		expect(await new SondagemVideo(executar).sondar("a.mp4")).toEqual({ temVideo: true, duracaoSegundos: 0 });
	});

	it("ffprobe ausente é falha transitória", async () => {
		const executar = jest.fn().mockRejectedValue(new Error("spawn ffprobe ENOENT"));

		await expect(new SondagemVideo(executar).sondar("a.mp4")).rejects.toBeInstanceOf(FalhaTransitoria);
	});
});
