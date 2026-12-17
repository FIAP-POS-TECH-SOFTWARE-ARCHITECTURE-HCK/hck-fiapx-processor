import { PublishCommand, type SNSClient } from "@aws-sdk/client-sns";
import { validarEnvelope } from "../contratos/contratos";
import type { EnvelopeEvento } from "./envelope";

const TIMEOUT_PUBLICACAO_MS = 10_000;

const texto = (valor: string) => ({ DataType: "String", StringValue: valor });

export interface PublicadorEventos {
	publicar(evento: EnvelopeEvento): Promise<void>;
}

/**
 * Publica direto no tópico de eventos (sem outbox: o processor não tem banco, e a republicação é segura
 * porque os ids de resultado são determinísticos). Nada fora do contrato sai daqui.
 */
export class SnsPublicador implements PublicadorEventos {
	private readonly topicoArn: string;

	constructor(
		private readonly sns: SNSClient,
		topicoArn: string | undefined,
	) {
		if (!topicoArn) throw new Error("SNS_TOPICO_EVENTOS_ARN não definido");
		this.topicoArn = topicoArn;
	}

	async publicar(evento: EnvelopeEvento): Promise<void> {
		const { valido, erros } = validarEnvelope(evento);
		if (!valido) throw new Error(`Evento ${evento.tipo} fora do contrato: ${erros.join("; ")}`);
		await this.sns.send(
			new PublishCommand({
				TopicArn: this.topicoArn,
				Message: JSON.stringify(evento),
				MessageAttributes: { tipo: texto(evento.tipo), origem: texto(evento.origem), correlacaoId: texto(evento.correlacaoId) },
			}),
			{ abortSignal: AbortSignal.timeout(TIMEOUT_PUBLICACAO_MS) },
		);
	}
}
