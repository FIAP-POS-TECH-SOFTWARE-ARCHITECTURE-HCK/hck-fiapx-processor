import { Controller, Get, Header } from "@nestjs/common";
import { registroMetricas } from "./metricas";

@Controller("metrics")
export class MetricsController {
	@Get()
	@Header("Content-Type", registroMetricas.contentType)
	async coletar(): Promise<string> {
		return registroMetricas.metrics();
	}
}
