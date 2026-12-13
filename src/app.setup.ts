import { INestApplication, ValidationError, ValidationPipe } from "@nestjs/common";
import helmet from "helmet";
import { ErroDominio } from "./common/errors/erro-dominio";
import { FiltroErros } from "./common/errors/filtro-erros";
import { correlacaoMiddleware } from "./common/logging/correlacao.middleware";
import { medirRequisicoesMiddleware } from "./common/metrics/metricas";

const camposInvalidos = (erros: ValidationError[], prefixo = ""): string[] =>
	erros.flatMap((erro) => {
		const campo = `${prefixo}${erro.property}`;
		const filhos = camposInvalidos(erro.children ?? [], `${campo}.`);
		return erro.constraints ? [campo, ...filhos] : filhos;
	});

/** Configuração comum da aplicação, usada no main.ts e nos testes. */
export function configurarApp<T extends INestApplication>(app: T): T {
	app.use(correlacaoMiddleware);
	app.use(medirRequisicoesMiddleware);
	app.use(helmet());
	app.setGlobalPrefix("api", { exclude: ["health", "metrics"] });
	app.useGlobalPipes(
		new ValidationPipe({
			whitelist: true,
			forbidNonWhitelisted: true,
			transform: true,
			exceptionFactory: (erros) => new ErroDominio("DADOS_INVALIDOS", `Dados inválidos: ${camposInvalidos(erros).join(", ")}`, 400),
		}),
	);
	app.useGlobalFilters(new FiltroErros());
	app.enableShutdownHooks();
	return app;
}
