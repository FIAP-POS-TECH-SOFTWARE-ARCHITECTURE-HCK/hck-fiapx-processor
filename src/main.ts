import { NestFactory } from "@nestjs/core";
import { Logger } from "nestjs-pino";
import { AppModule } from "./app.module";
import { configurarApp } from "./app.setup";

async function bootstrap(): Promise<void> {
	const app = configurarApp(await NestFactory.create(AppModule, { bufferLogs: true }));
	app.useLogger(app.get(Logger));
	await app.listen(Number(process.env.PORT ?? 3003));
}

void bootstrap();
