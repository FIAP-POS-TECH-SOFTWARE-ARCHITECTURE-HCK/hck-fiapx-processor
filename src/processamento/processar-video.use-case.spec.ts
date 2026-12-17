import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UploadRecebido } from "../contratos/extrair-upload";
import type { EnvelopeEvento } from "../mensageria/envelope";
import { idEvento } from "../mensageria/id-evento";
import type { MetadadosOriginal } from "./armazenamento.s3";
import { registroMetricas } from "../common/metrics/metricas";
import { resultadosProcessamento } from "../common/metrics/metricas-processamento";
import { FalhaPermanente } from "./erros-processamento";
import { ProcessarVideoUseCase } from "./processar-video.use-case";

const USUARIO = "3f6c2a1e-8b4d-4c7a-9e2f-1a2b3c4d5e6f";
const VIDEO = "7d9e4b2c-1f3a-4e5b-8c6d-2b3c4d5e6f70";
const CHAVE_ZIP = `zips/${USUARIO}/${VIDEO}.zip`;

const upload: UploadRecebido = {
	bucket: "bucket",
	chave: `uploads/${USUARIO}/${VIDEO}.mp4`,
	usuarioId: USUARIO,
	videoId: VIDEO,
	extensao: "mp4",
	tamanhoBytes: 1000,
};

const original: MetadadosOriginal = {
	email: "maria@exemplo.com",
	nome: "Maria Souza",
	nomeArquivo: "férias.mp4",
	correlacaoId: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f",
};

const existe = (caminho: string) =>
	access(caminho).then(
		() => true,
		() => false,
	);

function criar() {
	const chamadas: string[] = [];
	const eventos: EnvelopeEvento[] = [];
	const registrar =
		<T>(nome: string, retorno?: T) =>
		async () => {
			chamadas.push(nome);
			return retorno as T;
		};
	const dep = {
		armazenamento: {
			lerOriginal: jest.fn(registrar("lerOriginal", original as MetadadosOriginal | null)),
			lerZipConcluido: jest.fn(registrar("lerZipConcluido", null as { quantidadeFrames: number; tamanhoBytes: number } | null)),
			baixar: jest.fn(registrar<void>("baixar")),
			apagar: jest.fn(registrar<void>("apagar")),
		},
		empacotador: { enviar: jest.fn(registrar("empacotar", { tamanhoBytes: 4321 })) },
		sondagem: { validar: jest.fn(registrar("sondar", { temVideo: true, duracaoSegundos: 3 })) },
		extrator: { extrair: jest.fn(registrar("extrair", { frames: ["a/frame_0001.png", "a/frame_0002.png", "a/frame_0003.png"] })) },
		publicador: {
			publicar: jest.fn(async (evento: EnvelopeEvento) => {
				chamadas.push(`publicar:${evento.tipo}`);
				eventos.push(evento);
			}),
		},
		config: { diretorioTrabalho: "", duracaoMaximaSegundos: 1800 },
	};
	return { dep, chamadas, eventos };
}

describe("ProcessarVideoUseCase", () => {
	let base: string;

	beforeEach(async () => {
		base = await mkdtemp(join(tmpdir(), "processar-"));
	});

	afterEach(async () => {
		await rm(base, { recursive: true, force: true });
	});

	const novo = () => {
		const ctx = criar();
		ctx.dep.config.diretorioTrabalho = base;
		return { ...ctx, casoDeUso: new ProcessarVideoUseCase(ctx.dep) };
	};

	it("segue a ordem: original, zip, iniciado, baixa, sonda, extrai, empacota, processado, apaga", async () => {
		const { casoDeUso, chamadas, eventos, dep } = novo();

		const resultado = await casoDeUso.executar(upload, { tentativa: 2 });

		expect(resultado).toBe("SUCESSO");
		expect(chamadas).toEqual([
			"lerOriginal",
			"lerZipConcluido",
			"publicar:ProcessamentoIniciado",
			"baixar",
			"sondar",
			"extrair",
			"empacotar",
			"publicar:VideoProcessado",
			"apagar",
		]);
		expect(dep.armazenamento.baixar).toHaveBeenCalledWith("bucket", upload.chave, join(base, VIDEO, "entrada.mp4"));
		expect(dep.empacotador.enviar).toHaveBeenCalledWith("bucket", expect.any(Array), CHAVE_ZIP);
		expect(eventos[0]).toMatchObject({
			tipo: "ProcessamentoIniciado",
			correlacaoId: original.correlacaoId,
			payload: { videoId: VIDEO, usuarioId: USUARIO, tentativa: 2 },
		});
		expect(eventos[1]).toMatchObject({
			eventoId: idEvento(VIDEO, "VideoProcessado"),
			tipo: "VideoProcessado",
			payload: {
				chaveZip: CHAVE_ZIP,
				tamanhoZipBytes: 4321,
				quantidadeFrames: 3,
				email: "maria@exemplo.com",
				nome: "Maria Souza",
				nomeArquivo: "férias.mp4",
			},
		});
	});

	it("zip já pronto: não reprocessa e republica VideoProcessado com o mesmo eventoId", async () => {
		const { casoDeUso, dep, eventos } = novo();
		dep.armazenamento.lerZipConcluido.mockResolvedValue({ quantidadeFrames: 62, tamanhoBytes: 999 });

		const resultado = await casoDeUso.executar(upload, { tentativa: 1 });

		expect(resultado).toBe("SUCESSO");
		expect(dep.extrator.extrair).not.toHaveBeenCalled();
		expect(dep.sondagem.validar).not.toHaveBeenCalled();
		expect(eventos).toHaveLength(1);
		expect(eventos[0]).toMatchObject({
			eventoId: idEvento(VIDEO, "VideoProcessado"),
			tipo: "VideoProcessado",
			payload: { quantidadeFrames: 62, tamanhoZipBytes: 999 },
		});
		expect(dep.armazenamento.apagar).toHaveBeenCalledWith("bucket", upload.chave);
	});

	it("original não existe mais (excluído ou expirado): IGNORADO, sem publicar nada", async () => {
		const { casoDeUso, dep } = novo();
		dep.armazenamento.lerOriginal.mockResolvedValue(null);

		expect(await casoDeUso.executar(upload, { tentativa: 1 })).toBe("IGNORADO");
		expect(dep.publicador.publicar).not.toHaveBeenCalled();
	});

	it("falha do SNS é transitória e o original não é apagado", async () => {
		const { casoDeUso, dep } = novo();
		dep.publicador.publicar.mockRejectedValue(new Error("SNS fora"));

		expect(await casoDeUso.executar(upload, { tentativa: 1 })).toBe("FALHA_TRANSITORIA");
		expect(dep.armazenamento.apagar).not.toHaveBeenCalled();
	});

	it("falha do vídeo publica VideoFalhou com id determinístico e apaga o original", async () => {
		const { casoDeUso, dep, eventos } = novo();
		dep.sondagem.validar.mockRejectedValue(new FalhaPermanente("FORMATO_INVALIDO", "O arquivo enviado não é um vídeo reconhecido."));

		const resultado = await casoDeUso.executar(upload, { tentativa: 1 });

		expect(resultado).toBe("FALHA_PERMANENTE");
		expect(dep.extrator.extrair).not.toHaveBeenCalled();
		expect(eventos.at(-1)).toMatchObject({
			eventoId: idEvento(VIDEO, "VideoFalhou"),
			tipo: "VideoFalhou",
			payload: { codigo: "FORMATO_INVALIDO", motivo: "O arquivo enviado não é um vídeo reconhecido.", nomeArquivo: "férias.mp4" },
		});
		expect(dep.armazenamento.apagar).toHaveBeenCalledWith("bucket", upload.chave);
	});

	it("nenhum frame extraído é SEM_FRAMES", async () => {
		const { casoDeUso, dep, eventos } = novo();
		dep.extrator.extrair.mockResolvedValue({ frames: [] });

		expect(await casoDeUso.executar(upload, { tentativa: 1 })).toBe("FALHA_PERMANENTE");
		expect(eventos.at(-1)).toMatchObject({ tipo: "VideoFalhou", payload: { codigo: "SEM_FRAMES" } });
		expect(dep.empacotador.enviar).not.toHaveBeenCalled();
	});

	it("se não consegue publicar VideoFalhou, fica transitória e mantém o original", async () => {
		const { casoDeUso, dep } = novo();
		dep.sondagem.validar.mockRejectedValue(new FalhaPermanente("FORMATO_INVALIDO", "x"));
		dep.publicador.publicar.mockImplementation(async (evento: EnvelopeEvento) => {
			if (evento.tipo === "VideoFalhou") throw new Error("SNS fora");
		});

		expect(await casoDeUso.executar(upload, { tentativa: 1 })).toBe("FALHA_TRANSITORIA");
		expect(dep.armazenamento.apagar).not.toHaveBeenCalled();
	});

	it("correlação inválida no metadata vira um id novo", async () => {
		const { casoDeUso, dep, eventos } = novo();
		dep.armazenamento.lerOriginal.mockResolvedValue({ ...original, correlacaoId: "" });

		await casoDeUso.executar(upload, { tentativa: 1 });

		expect(eventos[0].correlacaoId).toMatch(/^[0-9a-f-]{36}$/);
	});

	it("apaga o diretório de trabalho em sucesso e em erro", async () => {
		const sucesso = novo();
		sucesso.dep.armazenamento.baixar.mockImplementation(async () => {
			expect(await existe(join(base, VIDEO, "frames"))).toBe(true);
		});
		await sucesso.casoDeUso.executar(upload, { tentativa: 1 });
		expect(await existe(join(base, VIDEO))).toBe(false);

		const erro = novo();
		erro.dep.empacotador.enviar.mockRejectedValue(new Error("disco cheio"));
		expect(await erro.casoDeUso.executar(upload, { tentativa: 1 })).toBe("FALHA_TRANSITORIA");
		expect(await existe(join(base, VIDEO))).toBe(false);
	});
});

describe("ProcessarVideoUseCase (métricas)", () => {
	const contagem = async (resultado: string, codigo = "") => {
		const metrica = (await registroMetricas.getMetricsAsJSON()).find((m) => m.name === "fiapx_processamento_resultado_total");
		return metrica?.values.find((v) => v.labels.resultado === resultado && v.labels.codigo === codigo)?.value ?? 0;
	};

	beforeEach(() => resultadosProcessamento.reset());

	it("conta sucesso e falha permanente com o código, e volta o gauge para 0", async () => {
		const base = await mkdtemp(join(tmpdir(), "metricas-"));
		const sucesso = criar();
		sucesso.dep.config.diretorioTrabalho = base;
		const falha = criar();
		falha.dep.config.diretorioTrabalho = base;
		falha.dep.sondagem.validar.mockRejectedValue(new FalhaPermanente("VIDEO_MUITO_LONGO", "longo"));
		sucesso.dep.sondagem.validar.mockImplementation(async () => {
			expect(await registroMetricas.metrics()).toContain("fiapx_processamento_em_andamento 1");
			return { temVideo: true, duracaoSegundos: 3 };
		});

		await new ProcessarVideoUseCase(sucesso.dep).executar(upload, { tentativa: 1 });
		await new ProcessarVideoUseCase(falha.dep).executar(upload, { tentativa: 1 });

		expect(await contagem("SUCESSO")).toBe(1);
		expect(await contagem("FALHA_PERMANENTE", "VIDEO_MUITO_LONGO")).toBe(1);
		expect(await registroMetricas.metrics()).toContain("fiapx_processamento_em_andamento 0");
		await rm(base, { recursive: true, force: true });
	});
});
