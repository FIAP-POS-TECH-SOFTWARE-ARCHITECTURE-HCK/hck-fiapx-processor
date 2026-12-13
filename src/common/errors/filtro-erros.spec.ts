import { Body, Controller, Get, HttpException, INestApplication, NotFoundException, Post } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { IsEmail, IsString, MinLength } from "class-validator";
import request from "supertest";
import { configurarApp } from "../../app.setup";
import { ErroDominio } from "./erro-dominio";

class CadastroTeste {
	@IsEmail()
	email!: string;

	@IsString()
	@MinLength(8)
	senha!: string;
}

@Controller("teste")
class ControllerTeste {
	@Get("dominio")
	dominio(): never {
		throw new ErroDominio("EXTENSAO_NAO_SUPORTADA", "Formato não suportado", 400);
	}

	@Get("conflito")
	conflito(): never {
		throw new ErroDominio("EMAIL_JA_CADASTRADO", "E-mail já cadastrado", 409);
	}

	@Get("desconhecido")
	desconhecido(): never {
		throw new Error("falha secreta no banco");
	}

	@Get("http")
	http(): never {
		throw new NotFoundException();
	}

	@Get("http-texto")
	httpTexto(): never {
		throw new HttpException("Muitas requisições", 429);
	}

	@Get("nao-erro")
	naoErro(): never {
		// eslint-disable-next-line @typescript-eslint/only-throw-error
		throw "texto solto";
	}

	@Post("validacao")
	validacao(@Body() corpo: CadastroTeste): CadastroTeste {
		return corpo;
	}
}

describe("FiltroErros", () => {
	let app: INestApplication;

	beforeAll(async () => {
		const modulo = await Test.createTestingModule({ controllers: [ControllerTeste] }).compile();
		app = configurarApp(modulo.createNestApplication({ logger: false }));
		await app.init();
	});

	afterAll(async () => {
		await app.close();
	});

	it("responde ErroDominio com o status e o código do erro", async () => {
		const resposta = await request(app.getHttpServer()).get("/api/teste/dominio").set("x-correlation-id", "abc-123");
		expect(resposta.status).toBe(400);
		expect(resposta.body).toEqual({
			statusCode: 400,
			codigo: "EXTENSAO_NAO_SUPORTADA",
			mensagem: "Formato não suportado",
			correlacaoId: "abc-123",
		});
	});

	it("respeita o statusCode do ErroDominio", async () => {
		const resposta = await request(app.getHttpServer()).get("/api/teste/conflito");
		expect(resposta.status).toBe(409);
		expect(resposta.body.codigo).toBe("EMAIL_JA_CADASTRADO");
	});

	it("responde erro desconhecido com 500 ERRO_INTERNO sem stack nem mensagem interna", async () => {
		const resposta = await request(app.getHttpServer()).get("/api/teste/desconhecido");
		expect(resposta.status).toBe(500);
		expect(resposta.body.codigo).toBe("ERRO_INTERNO");
		expect(JSON.stringify(resposta.body)).not.toContain("falha secreta");
		expect(JSON.stringify(resposta.body)).not.toContain("at ");
	});

	it("responde erro de validação com 400 DADOS_INVALIDOS listando os campos", async () => {
		const resposta = await request(app.getHttpServer())
			.post("/api/teste/validacao")
			.send({ email: "nao-e-email", senha: "123", extra: "x" });
		expect(resposta.status).toBe(400);
		expect(resposta.body.codigo).toBe("DADOS_INVALIDOS");
		expect(resposta.body.mensagem).toContain("email");
		expect(resposta.body.mensagem).toContain("senha");
		expect(resposta.body.mensagem).toContain("extra");
	});

	it("responde HttpException do Nest no mesmo formato", async () => {
		const resposta = await request(app.getHttpServer()).get("/api/teste/http");
		expect(resposta.status).toBe(404);
		expect(resposta.body).toMatchObject({ statusCode: 404, codigo: "NAO_ENCONTRADO" });
	});

	it("usa a mensagem da HttpException com corpo em texto", async () => {
		const resposta = await request(app.getHttpServer()).get("/api/teste/http-texto");
		expect(resposta.status).toBe(429);
		expect(resposta.body).toMatchObject({ codigo: "LIMITE_EXCEDIDO", mensagem: "Muitas requisições" });
	});

	it("responde 500 ERRO_INTERNO quando o lançado não é um Error", async () => {
		const resposta = await request(app.getHttpServer()).get("/api/teste/nao-erro");
		expect(resposta.status).toBe(500);
		expect(resposta.body.codigo).toBe("ERRO_INTERNO");
	});

	it("responde rota inexistente com 404 NAO_ENCONTRADO", async () => {
		const resposta = await request(app.getHttpServer()).get("/api/nao-existe");
		expect(resposta.status).toBe(404);
		expect(resposta.body.codigo).toBe("NAO_ENCONTRADO");
	});
});
