import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import type { Response } from "express";
import { obterCorrelacaoId } from "../logging/correlacao";
import { ErroDominio } from "./erro-dominio";

export type CorpoErro = { statusCode: number; codigo: string; mensagem: string; correlacaoId: string };

const CODIGOS_HTTP: Record<number, string> = {
	400: "DADOS_INVALIDOS",
	401: "NAO_AUTENTICADO",
	403: "ACESSO_NEGADO",
	404: "NAO_ENCONTRADO",
	429: "LIMITE_EXCEDIDO",
};

function mensagemHttp(excecao: HttpException): string {
	const corpo = excecao.getResponse();
	if (typeof corpo === "object" && corpo !== null && "message" in corpo) {
		const mensagem = corpo.message;
		return Array.isArray(mensagem) ? mensagem.map(String).join("; ") : String(mensagem);
	}
	return excecao.message;
}

/** Converte qualquer exceção no formato de erro único dos serviços: `{ statusCode, codigo, mensagem, correlacaoId }`. */
@Catch()
export class FiltroErros implements ExceptionFilter {
	private readonly logger = new Logger(FiltroErros.name);

	catch(excecao: unknown, host: ArgumentsHost): void {
		const http = host.switchToHttp();
		const res = http.getResponse<Response>();
		const corpo = this.corpo(excecao, obterCorrelacaoId());
		res.status(corpo.statusCode).json(corpo);
	}

	private corpo(excecao: unknown, correlacaoId: string): CorpoErro {
		if (excecao instanceof ErroDominio) {
			return { statusCode: excecao.statusCode, codigo: excecao.codigo, mensagem: excecao.message, correlacaoId };
		}
		if (excecao instanceof HttpException) {
			const statusCode = excecao.getStatus();
			return { statusCode, codigo: CODIGOS_HTTP[statusCode] ?? "ERRO_HTTP", mensagem: mensagemHttp(excecao), correlacaoId };
		}
		this.logger.error(excecao instanceof Error ? excecao.stack : String(excecao));
		return {
			statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
			codigo: "ERRO_INTERNO",
			mensagem: "Erro interno do servidor",
			correlacaoId,
		};
	}
}
