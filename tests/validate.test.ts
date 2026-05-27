import { describe, it, expect } from "vitest";
import { isConfig } from "../src/validate.js";

const validServer = { name: "main", command: "node", args: ["index.js"] };
const validConfig = { name: "app", version: "1.0.0", servers: [validServer] };

describe("isConfig", () => {
  describe("valid inputs", () => {
    it("returns true for a fully valid Config object", () => {
      expect(isConfig(validConfig)).toBe(true);
    });

    it("returns true for a Config with an empty servers array", () => {
      expect(isConfig({ ...validConfig, servers: [] })).toBe(true);
    });
  });

  describe("invalid top-level shape", () => {
    it("returns false for null", () => {
      expect(isConfig(null)).toBe(false);
    });

    it("returns false for a number", () => {
      expect(isConfig(42)).toBe(false);
    });

    it("returns false for an empty object", () => {
      expect(isConfig({})).toBe(false);
    });

    it("returns false when name is missing", () => {
      const { name: _, ...rest } = validConfig;
      expect(isConfig(rest)).toBe(false);
    });

    it("returns false when version is missing", () => {
      const { version: _, ...rest } = validConfig;
      expect(isConfig(rest)).toBe(false);
    });

    it("returns false when servers is missing", () => {
      const { servers: _, ...rest } = validConfig;
      expect(isConfig(rest)).toBe(false);
    });

    it("returns false when servers is not an array", () => {
      expect(isConfig({ ...validConfig, servers: "not-an-array" })).toBe(false);
    });
  });

  describe("invalid server items", () => {
    it("returns false when servers contains null", () => {
      expect(isConfig({ ...validConfig, servers: [null] })).toBe(false);
    });

    it("returns false when servers contains a number", () => {
      expect(isConfig({ ...validConfig, servers: [42] })).toBe(false);
    });

    it("returns false when a server item is missing name", () => {
      const { name: _, ...rest } = validServer;
      expect(isConfig({ ...validConfig, servers: [rest] })).toBe(false);
    });

    it("returns false when a server item is missing command", () => {
      const { command: _, ...rest } = validServer;
      expect(isConfig({ ...validConfig, servers: [rest] })).toBe(false);
    });

    it("returns false when a server item is missing args", () => {
      const { args: _, ...rest } = validServer;
      expect(isConfig({ ...validConfig, servers: [rest] })).toBe(false);
    });

    it("returns false when a server item args is not an array", () => {
      expect(isConfig({ ...validConfig, servers: [{ ...validServer, args: "index.js" }] })).toBe(false);
    });

    it("returns false when a server item args contains a non-string", () => {
      expect(isConfig({ ...validConfig, servers: [{ ...validServer, args: [42] }] })).toBe(false);
    });
  });
});
