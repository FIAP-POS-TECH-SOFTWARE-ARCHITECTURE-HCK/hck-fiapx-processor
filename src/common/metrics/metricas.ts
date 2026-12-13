import type { NextFunction, Request, Response } from "express";
import { collectDefaultMetrics, Histogram, Registry } from "prom-client";

/** Registro único do processo: métricas default (prefixo fiapx_) e as da aplicação. */
export const registroMetricas = new Registry();
collectDefaultMetrics({ register: registroMetricas, prefix: "fiapx_" });

export const duracaoRequisicoes = new Histogram({
	name: "fiapx_http_request_duration_seconds",
	help: "Duração das requisições HTTP em segundos",
	labelNames: ["metodo", "rota", "status"] as const,
	buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
	registers: [registroMetricas],
});

/** Mede toda requisição. A rota é o padrão do Express (ex.: /api/videos/:id); sem rota casada vira "nao_mapeada". */
export function medirRequisicoesMiddleware(req: Request, res: Response, next: NextFunction): void {
	const parar = duracaoRequisicoes.startTimer();
	res.on("finish", () => {
		const rota = (req.route as { path?: string } | undefined)?.path;
		const caminho = rota ? `${req.baseUrl}${rota}` : "nao_mapeada";
		parar({ metodo: req.method, rota: caminho, status: String(res.statusCode) });
	});
	next();
}
