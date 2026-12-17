import { registroMetricas } from "./metricas";
import {
	duracaoProcessamento,
	framesPorVideo,
	processamentoEmAndamento,
	registrarResultado,
	resultadosProcessamento,
} from "./metricas-processamento";

const valor = async (nome: string, rotulos: Record<string, string> = {}): Promise<number | undefined> => {
	const metrica = (await registroMetricas.getMetricsAsJSON()).find((m) => m.name === nome);
	const amostra = metrica?.values.find((v) =>
		Object.entries(rotulos).every(([chave, esperado]) => String(v.labels[chave]) === esperado),
	);
	return amostra?.value;
};

describe("métricas de processamento", () => {
	beforeEach(() => {
		duracaoProcessamento.reset();
		framesPorVideo.reset();
		resultadosProcessamento.reset();
		processamentoEmAndamento.reset();
	});

	it("sucesso conta o resultado, mede a duração e os frames", async () => {
		registrarResultado("SUCESSO", 42, { frames: 30 });

		expect(await valor("fiapx_processamento_resultado_total", { resultado: "SUCESSO", codigo: "" })).toBe(1);
		expect(await valor("fiapx_processamento_duracao_segundos", { resultado: "SUCESSO", le: "60" })).toBe(1);
		expect(await valor("fiapx_processamento_frames", { le: "30" })).toBe(1);
	});

	it("falha permanente leva o código e também mede a duração", async () => {
		registrarResultado("FALHA_PERMANENTE", 3, { codigo: "FORMATO_INVALIDO" });

		expect(await valor("fiapx_processamento_resultado_total", { resultado: "FALHA_PERMANENTE", codigo: "FORMATO_INVALIDO" })).toBe(1);
		expect(await valor("fiapx_processamento_duracao_segundos", { resultado: "FALHA_PERMANENTE", le: "5" })).toBe(1);
	});

	it("transitória e ignorado só contam, sem duração", async () => {
		registrarResultado("FALHA_TRANSITORIA", 2);
		registrarResultado("IGNORADO", 0);

		expect(await valor("fiapx_processamento_resultado_total", { resultado: "FALHA_TRANSITORIA" })).toBe(1);
		expect(await valor("fiapx_processamento_resultado_total", { resultado: "IGNORADO" })).toBe(1);
		expect(await valor("fiapx_processamento_duracao_segundos", { le: "+Inf" })).toBeUndefined();
	});

	it("o gauge em andamento aparece no /metrics", async () => {
		processamentoEmAndamento.set(1);

		expect(await registroMetricas.metrics()).toContain("fiapx_processamento_em_andamento 1");
	});
});
