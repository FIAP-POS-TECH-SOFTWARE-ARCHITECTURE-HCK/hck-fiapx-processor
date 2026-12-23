import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { gerarVideo } from "../../test/helpers/gerar-video";
import { FalhaPermanente, FalhaTransitoria } from "./erros-processamento";
import { ExtratorFrames } from "./extrator-frames";

describe("ExtratorFrames (ffmpeg real)", () => {
	jest.setTimeout(30_000);

	let dir: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "extrator-"));
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	it("vídeo de 3 s vira 3 frames com os nomes do projeto base, em ordem", async () => {
		const entrada = join(dir, "entrada.mp4");
		await gerarVideo(entrada, { duracao: 3 });

		const { frames } = await new ExtratorFrames().extrair(entrada, dir);

		expect(frames.map((frame) => basename(frame))).toEqual(["frame_0001.png", "frame_0002.png", "frame_0003.png"]);
	});

	it("vídeo de meio segundo ainda gera 1 frame", async () => {
		const entrada = join(dir, "curto.mp4");
		await gerarVideo(entrada, { duracao: 0.5 });

		const { frames } = await new ExtratorFrames().extrair(entrada, dir);

		expect(frames).toHaveLength(1);
	});

	it("arquivo corrompido falha com ERRO_FFMPEG, sem caminho no motivo", async () => {
		const entrada = join(dir, "corrompido.mp4");
		await writeFile(entrada, "isto não é vídeo");

		const erro = await new ExtratorFrames().extrair(entrada, dir).catch((e: unknown) => e);

		expect(erro).toBeInstanceOf(FalhaPermanente);
		expect((erro as FalhaPermanente).codigo).toBe("ERRO_FFMPEG");
		expect((erro as FalhaPermanente).motivo).not.toContain(dir);
	});
});

describe("ExtratorFrames (ffmpeg simulado)", () => {
	it("passa os argumentos exatos, em array", async () => {
		const executar = jest.fn().mockResolvedValue({ codigo: 0, stdout: "", stderr: "" });
		const dir = await mkdtemp(join(tmpdir(), "extrator-"));

		await new ExtratorFrames(executar, "ffmpeg").extrair("/trabalho/v/entrada.mp4", dir);

		expect(executar).toHaveBeenCalledWith("ffmpeg", [
			"-hide_banner",
			"-loglevel",
			"error",
			"-i",
			"/trabalho/v/entrada.mp4",
			"-vf",
			"fps=1",
			"-y",
			join(dir, "frame_%04d.png"),
		]);
		await rm(dir, { recursive: true, force: true });
	});

	it("ordena os frames pelo número, também depois de frame_9999", async () => {
		const executar = jest.fn().mockResolvedValue({ codigo: 0, stdout: "", stderr: "" });
		const dir = await mkdtemp(join(tmpdir(), "extrator-"));
		for (const nome of ["frame_10000.png", "frame_9999.png", "frame_0002.png", "frame_10001.png", "frame_0001.png", "outro.txt"]) {
			await writeFile(join(dir, nome), "");
		}

		const { frames } = await new ExtratorFrames(executar, "ffmpeg").extrair("/trabalho/v/entrada.mp4", dir);

		expect(frames.map((frame) => basename(frame))).toEqual([
			"frame_0001.png",
			"frame_0002.png",
			"frame_9999.png",
			"frame_10000.png",
			"frame_10001.png",
		]);
		await rm(dir, { recursive: true, force: true });
	});

	it("código 1 vira ERRO_FFMPEG com a 1ª linha do stderr e sem /trabalho/", async () => {
		const executar = jest.fn().mockResolvedValue({
			codigo: 1,
			stdout: "",
			stderr: "\n/trabalho/v/entrada.mp4: Invalid data found when processing input\nsegunda linha\n",
		});

		const erro = (await new ExtratorFrames(executar)
			.extrair("/trabalho/v/entrada.mp4", "/trabalho/v")
			.catch((e: unknown) => e)) as FalhaPermanente;

		expect(erro).toBeInstanceOf(FalhaPermanente);
		expect(erro.codigo).toBe("ERRO_FFMPEG");
		expect(erro.motivo).toContain("Invalid data found when processing input");
		expect(erro.motivo).not.toContain("/trabalho/");
		expect(erro.motivo).not.toContain("segunda linha");
	});

	it("stderr vazio ainda dá um motivo legível", async () => {
		const executar = jest.fn().mockResolvedValue({ codigo: 1, stdout: "", stderr: "" });

		const erro = (await new ExtratorFrames(executar).extrair("a.mp4", "d").catch((e: unknown) => e)) as FalhaPermanente;

		expect(erro.motivo).toBe("Não foi possível extrair os frames do vídeo.");
	});

	it("ffmpeg ausente é falha transitória (problema do worker, não do vídeo)", async () => {
		const executar = jest.fn().mockRejectedValue(Object.assign(new Error("spawn ffmpeg ENOENT"), { code: "ENOENT" }));

		await expect(new ExtratorFrames(executar).extrair("a.mp4", "d")).rejects.toBeInstanceOf(FalhaTransitoria);
	});
});
