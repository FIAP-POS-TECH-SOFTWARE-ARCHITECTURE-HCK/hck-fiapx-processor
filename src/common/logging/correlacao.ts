import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

export const CABECALHO_CORRELACAO = "x-correlation-id";

const PADRAO_CORRELACAO = /^[A-Za-z0-9-]{1,128}$/;
const armazenamento = new AsyncLocalStorage<string>();

/** Aceita o id recebido só se tiver o formato seguro; senão gera um novo (evita lixo e injeção nos logs). */
export function normalizarCorrelacaoId(valor: unknown): string {
	return typeof valor === "string" && PADRAO_CORRELACAO.test(valor) ? valor : randomUUID();
}

/** Id de correlação do contexto atual (requisição HTTP ou mensagem de fila); vazio fora de contexto. */
export function obterCorrelacaoId(): string {
	return armazenamento.getStore() ?? "";
}

/** Executa `fn` com o id de correlação disponível em `obterCorrelacaoId()`. Usado pelos consumidores de fila. */
export function executarComCorrelacao<T>(id: string, fn: () => T): T {
	return armazenamento.run(id, fn);
}
