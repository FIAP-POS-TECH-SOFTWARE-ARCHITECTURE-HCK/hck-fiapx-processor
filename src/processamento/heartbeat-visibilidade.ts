import { ChangeMessageVisibilityCommand, type SQSClient } from "@aws-sdk/client-sqs";
import { Logger } from "@nestjs/common";

export type OpcoesHeartbeat = { intervaloMs: number; extensaoSegundos: number };

/** Enquanto o vídeo é processado, estende a visibilidade da mensagem para ela não voltar à fila no meio do trabalho. */
export class HeartbeatVisibilidade {
	private readonly logger = new Logger(HeartbeatVisibilidade.name);

	constructor(private readonly sqs: SQSClient) {}

	iniciar(filaUrl: string, receiptHandle: string, opcoes: OpcoesHeartbeat): { parar(): void } {
		const timer = setInterval(() => {
			this.sqs
				.send(
					new ChangeMessageVisibilityCommand({
						QueueUrl: filaUrl,
						ReceiptHandle: receiptHandle,
						VisibilityTimeout: opcoes.extensaoSegundos,
					}),
				)
				.catch((erro: Error) => this.logger.warn({ evento: "fila.falha_heartbeat", erro: erro.message }));
		}, opcoes.intervaloMs);
		return { parar: () => clearInterval(timer) };
	}
}
