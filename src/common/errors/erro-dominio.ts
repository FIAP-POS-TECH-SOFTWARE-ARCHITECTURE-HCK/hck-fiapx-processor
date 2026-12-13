/** Erro de regra de negócio, respondido no formato de erro do contrato (`codigo` + `mensagem`). */
export class ErroDominio extends Error {
	constructor(
		public readonly codigo: string,
		mensagem: string,
		public readonly statusCode = 400,
	) {
		super(mensagem);
		this.name = "ErroDominio";
	}
}
