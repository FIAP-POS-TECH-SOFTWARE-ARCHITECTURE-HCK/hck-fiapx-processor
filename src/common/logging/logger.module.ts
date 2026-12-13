import { Module, RequestMethod } from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import { LoggerModule as PinoLoggerModule, Params } from "nestjs-pino";
import type { DestinationStream } from "pino";
import { CABECALHO_CORRELACAO, obterCorrelacaoId } from "./correlacao";

/** Caminhos que nunca vão para o log (dados pessoais e credenciais). */
export const CAMPOS_REDIGIDOS = [
	"req.body.senha",
	"req.body.email",
	"req.headers.authorization",
	"req.headers.cookie",
	'res.headers["set-cookie"]',
	"*.email",
	"*.senha",
	"*.nome",
];

const ROTAS_SEM_LOG = new Set(["/health", "/metrics"]);

/** Opções do pino: JSON, com correlacaoId em todo registro e redação de dado pessoal. */
export function opcoesLogger(destino?: DestinationStream): Params {
	const opcoes = {
		level: process.env.LOG_LEVEL ?? "info",
		redact: { paths: CAMPOS_REDIGIDOS, censor: "[redigido]" },
		mixin: () => {
			const correlacaoId = obterCorrelacaoId();
			return correlacaoId ? { correlacaoId } : {};
		},
		genReqId: (req: IncomingMessage) => String(req.headers[CABECALHO_CORRELACAO] ?? ""),
		autoLogging: { ignore: (req: IncomingMessage) => ROTAS_SEM_LOG.has(req.url ?? "") },
		serializers: {
			req: (req: { method?: string; url?: string }) => ({ method: req.method, url: req.url }),
			res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
		},
	};
	return {
		pinoHttp: destino ? [opcoes, destino] : opcoes,
		// Sintaxe do path-to-regexp 8 (Express 5); o padrão "*" do nestjs-pino gera aviso de rota legada.
		forRoutes: [{ path: "{*caminho}", method: RequestMethod.ALL }],
	};
}

@Module({ imports: [PinoLoggerModule.forRoot(opcoesLogger())] })
export class LoggerModule {}
