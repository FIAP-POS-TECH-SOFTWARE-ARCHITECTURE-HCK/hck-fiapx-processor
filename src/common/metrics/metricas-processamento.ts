import { Counter, Gauge, Histogram } from "prom-client";
import { registroMetricas } from "./metricas";

export const duracaoProcessamento = new Histogram({
	name: "fiapx_processamento_duracao_segundos",
	help: "Tempo para processar um vídeo, do recebimento ao resultado publicado",
	labelNames: ["resultado"] as const,
	buckets: [5, 10, 30, 60, 120, 300, 600, 900, 1200, 1800],
	registers: [registroMetricas],
});

export const framesPorVideo = new Histogram({
	name: "fiapx_processamento_frames",
	help: "Quantidade de frames extraídos por vídeo",
	buckets: [1, 10, 30, 60, 120, 300, 600, 1200, 1800],
	registers: [registroMetricas],
});

export const resultadosProcessamento = new Counter({
	name: "fiapx_processamento_resultado_total",
	help: "Vídeos tratados por resultado e código de falha",
	labelNames: ["resultado", "codigo"] as const,
	registers: [registroMetricas],
});

export const processamentoEmAndamento = new Gauge({
	name: "fiapx_processamento_em_andamento",
	help: "1 enquanto o pod processa um vídeo, 0 quando está livre",
	registers: [registroMetricas],
});

/** Registra o fim de um processamento: contador sempre; duração só quando houve trabalho de verdade. */
export function registrarResultado(resultado: string, segundos: number, extras: { codigo?: string; frames?: number } = {}): void {
	resultadosProcessamento.inc({ resultado, codigo: extras.codigo ?? "" });
	if (resultado === "SUCESSO" || resultado === "FALHA_PERMANENTE") duracaoProcessamento.observe({ resultado }, segundos);
	if (extras.frames !== undefined) framesPorVideo.observe(extras.frames);
}
