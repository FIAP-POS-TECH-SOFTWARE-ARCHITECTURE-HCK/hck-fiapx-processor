import type { Config } from "jest";

// Testes de integração com Testcontainers (Postgres, Redis, MiniStack). Cobertura separada da unitária.
const config: Config = {
	moduleFileExtensions: ["js", "json", "ts"],
	rootDir: "..",
	roots: ["<rootDir>/test/integracao"],
	testRegex: "\\.int-spec\\.ts$",
	transform: { "^.+\\.ts$": "ts-jest" },
	testEnvironment: "node",
	maxWorkers: 1,
	testTimeout: 180_000,
	collectCoverageFrom: ["src/**/*.ts", "!src/**/*.spec.ts", "!src/main.ts", "!src/**/*.module.ts"],
	coverageDirectory: "coverage-integracao",
};

export default config;
