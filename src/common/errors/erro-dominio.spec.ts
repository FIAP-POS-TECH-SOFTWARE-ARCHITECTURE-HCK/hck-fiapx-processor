import { ErroDominio } from "./erro-dominio";

describe("ErroDominio", () => {
	it("usa 400 como statusCode padrão", () => {
		const erro = new ErroDominio("CODIGO", "mensagem");
		expect(erro.statusCode).toBe(400);
		expect(erro.codigo).toBe("CODIGO");
		expect(erro.message).toBe("mensagem");
		expect(erro).toBeInstanceOf(Error);
	});
});
