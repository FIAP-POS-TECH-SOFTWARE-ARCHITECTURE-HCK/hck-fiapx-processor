import type { Config } from "jest";

// Unit (src/**/*.spec.ts) e BDD (test/bdd/**/*.steps.ts) rodam juntos e contam na mesma cobertura.
const config: Config = {
	moduleFileExtensions: ["js", "json", "ts"],
	rootDir: ".",
	roots: ["<rootDir>/src", "<rootDir>/test/bdd"],
	testRegex: "\\.(spec|steps)\\.ts$",
	transform: { "^.+\\.ts$": "ts-jest" },
	testEnvironment: "node",
	collectCoverageFrom: ["src/**/*.ts", "!src/**/*.spec.ts"],
	coveragePathIgnorePatterns: ["/node_modules/", "src/main.ts", ".*\\.module\\.ts$", ".*\\.dto\\.ts$"],
	coverageDirectory: "coverage",
	coverageReporters: ["text", "text-summary", "lcov", "json-summary"],
	coverageThreshold: {
		global: { statements: 80, branches: 80, functions: 80, lines: 80 },
	},
};

export default config;
