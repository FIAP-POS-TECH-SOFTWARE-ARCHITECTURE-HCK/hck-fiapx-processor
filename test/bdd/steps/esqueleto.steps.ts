import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { defineFeature, loadFeature } from "jest-cucumber";
import { join } from "node:path";
import request from "supertest";
import { configurarApp } from "../../../src/app.setup";
import { HealthModule } from "../../../src/modules/health/health.module";

const funcionalidade = loadFeature(join(__dirname, "..", "features", "esqueleto.feature"));

defineFeature(funcionalidade, (cenario) => {
	let app: INestApplication;
	let resposta: request.Response;

	afterEach(async () => {
		await app?.close();
	});

	cenario("Consultar a saúde", ({ given, when, then }) => {
		given("o serviço no ar", async () => {
			const modulo = await Test.createTestingModule({ imports: [HealthModule] }).compile();
			app = configurarApp(modulo.createNestApplication({ logger: false }));
			await app.init();
		});

		when("consulto a saúde", async () => {
			resposta = await request(app.getHttpServer()).get("/health");
		});

		then("recebo ok", () => {
			expect(resposta.status).toBe(200);
			expect(resposta.body).toEqual({ status: "ok" });
		});
	});
});
