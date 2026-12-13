import { criarClienteAws } from "./criar-cliente-aws";

class ClienteFalso {
	constructor(public readonly cfg: Record<string, unknown>) {}
}

describe("criarClienteAws", () => {
	const ambienteOriginal = { ...process.env };

	afterEach(() => {
		process.env = { ...ambienteOriginal };
	});

	it("usa AWS_REGION e o endpoint local quando AWS_ENDPOINT_URL existe", () => {
		process.env.AWS_REGION = "sa-east-1";
		process.env.AWS_ENDPOINT_URL = "http://localhost:4566";
		expect(criarClienteAws(ClienteFalso).cfg).toEqual({
			region: "sa-east-1",
			endpoint: "http://localhost:4566",
			forcePathStyle: true,
		});
	});

	it("usa us-east-1 e nenhum endpoint quando nada está definido", () => {
		delete process.env.AWS_REGION;
		delete process.env.AWS_ENDPOINT_URL;
		expect(criarClienteAws(ClienteFalso).cfg).toEqual({ region: "us-east-1" });
	});
});
