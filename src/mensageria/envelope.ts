import { randomUUID } from "node:crypto";

export type TipoEventoProcessor = "ProcessamentoIniciado" | "VideoProcessado" | "VideoFalhou";

/** Envelope dos eventos de domínio (`contratos/schemas/envelope.schema.json`). */
export interface EnvelopeEvento<T extends object = Record<string, unknown>> {
	eventoId: string;
	tipo: TipoEventoProcessor;
	versao: 1;
	ocorridoEm: string;
	origem: "processor";
	correlacaoId: string;
	payload: T;
}

/** Cria um evento do processor. Sem `eventoId`, gera um novo; com, mantém (republicação idempotente). */
export function criarEnvelope<T extends object>(
	tipo: TipoEventoProcessor,
	payload: T,
	correlacaoId: string,
	eventoId: string = randomUUID(),
): EnvelopeEvento<T> {
	return { eventoId, tipo, versao: 1, ocorridoEm: new Date().toISOString(), origem: "processor", correlacaoId, payload };
}
