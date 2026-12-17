import { idEvento, uuidV5 } from "./id-evento";

const VIDEO = "7d9e4b2c-1f3a-4e5b-8c6d-2b3c4d5e6f70";

describe("idEvento", () => {
	it("bate com a implementação de referência do UUID v5", () => {
		expect(idEvento(VIDEO, "VideoProcessado")).toBe("9327da18-7f1c-5374-9293-1eaf3c009865");
		expect(idEvento(VIDEO, "VideoFalhou")).toBe("882bdd32-7562-5bae-8374-d7cdc6dd6d87");
	});

	it("é estável para o mesmo vídeo e tipo, e diferente entre tipos", () => {
		expect(idEvento(VIDEO, "VideoProcessado")).toBe(idEvento(VIDEO, "VideoProcessado"));
		expect(idEvento(VIDEO, "VideoProcessado")).not.toBe(idEvento(VIDEO, "VideoFalhou"));
	});

	it("sai com versão 5 e variante RFC", () => {
		expect(uuidV5("qualquer", "00000000-0000-0000-0000-000000000000")).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
	});
});
