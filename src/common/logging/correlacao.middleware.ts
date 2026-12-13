import type { NextFunction, Request, Response } from "express";
import { CABECALHO_CORRELACAO, executarComCorrelacao, normalizarCorrelacaoId } from "./correlacao";

/** Primeiro middleware da aplicação: fixa o x-correlation-id da requisição, devolve na resposta e abre o contexto. */
export function correlacaoMiddleware(req: Request, res: Response, next: NextFunction): void {
	const id = normalizarCorrelacaoId(req.headers[CABECALHO_CORRELACAO]);
	req.headers[CABECALHO_CORRELACAO] = id;
	res.setHeader(CABECALHO_CORRELACAO, id);
	executarComCorrelacao(id, next);
}
