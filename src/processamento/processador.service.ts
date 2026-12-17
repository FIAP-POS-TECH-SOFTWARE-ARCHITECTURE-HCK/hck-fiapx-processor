import { BeforeApplicationShutdown, OnApplicationBootstrap } from "@nestjs/common";
import type { ConsumidorProcessamento } from "./consumidor-processamento";

/** Um pouco abaixo do terminationGracePeriodSeconds (900 s), para sobrar tempo de devolver a mensagem. */
export const ESPERA_DESLIGAMENTO_MS = 870_000;

/** Liga o consumidor quando a aplicação sobe e, no SIGTERM, para de buscar e espera o vídeo atual. */
export class ProcessadorService implements OnApplicationBootstrap, BeforeApplicationShutdown {
	constructor(
		private readonly consumidor: Pick<ConsumidorProcessamento, "iniciar" | "parar">,
		private readonly esperaMaximaMs = Number(process.env.ESPERA_DESLIGAMENTO_MS ?? ESPERA_DESLIGAMENTO_MS),
	) {}

	onApplicationBootstrap(): void {
		this.consumidor.iniciar();
	}

	async beforeApplicationShutdown(): Promise<void> {
		await this.consumidor.parar(this.esperaMaximaMs);
	}
}
