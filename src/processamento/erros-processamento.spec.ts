import { FalhaPermanente, FalhaTransitoria, resumirSaidaErro } from "./erros-processamento";

describe("FalhaPermanente", () => {
	it("limita o motivo a 500 caracteres", () => {
		const falha = new FalhaPermanente("ERRO_FFMPEG", "x".repeat(800));

		expect(falha.motivo).toHaveLength(500);
		expect(falha.message).toBe(falha.motivo);
		expect(falha.name).toBe("FalhaPermanente");
	});

	it("motivo vazio vira o próprio código", () => {
		expect(new FalhaPermanente("SEM_FRAMES", "   ").motivo).toBe("SEM_FRAMES");
	});
});

describe("FalhaTransitoria", () => {
	it("guarda a causa", () => {
		const causa = new Error("rede");

		const falha = new FalhaTransitoria("S3 indisponível", { cause: causa });

		expect(falha.cause).toBe(causa);
		expect(falha.name).toBe("FalhaTransitoria");
	});
});

describe("resumirSaidaErro", () => {
	it("pega a 1ª linha não vazia e troca os caminhos conhecidos", () => {
		const resumo = resumirSaidaErro("\n\n/trabalho/abc/entrada.mp4: moov atom not found\noutra", ["/trabalho/abc/entrada.mp4"]);

		expect(resumo).toBe("<arquivo>: moov atom not found");
	});

	it("troca caminhos absolutos desconhecidos, Unix e Windows", () => {
		expect(resumirSaidaErro("Erro em /var/tmp/x/y.png ao gravar", [])).toBe("Erro em <arquivo> ao gravar");
		expect(resumirSaidaErro("Erro em C:\\Users\\a\\b.png ao gravar", [])).toBe("Erro em <arquivo> ao gravar");
	});

	it("saída vazia vira texto vazio", () => {
		expect(resumirSaidaErro("", ["/x"])).toBe("");
	});
});
