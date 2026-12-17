import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { LoggerModule } from "./common/logging/logger.module";
import { MetricsModule } from "./common/metrics/metrics.module";
import { HealthModule } from "./modules/health/health.module";
import { ProcessamentoModule } from "./processamento/processamento.module";

@Module({
	imports: [ConfigModule.forRoot({ isGlobal: true }), LoggerModule, MetricsModule, HealthModule, ProcessamentoModule],
})
export class AppModule {}
