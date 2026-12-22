import { Validator } from '@seriousme/openapi-schema-validator';
import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../src/index.js';
import { testServer } from './fixtures.js';

/** Dokümandaki tüm `$ref` değerlerini toplar. */
function collectRefs(value: unknown, refs = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, refs);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      if (key === '$ref' && typeof child === 'string') refs.add(child);
      else collectRefs(child, refs);
    }
  }
  return refs;
}

/** Hono yolunu (`/a/:id`) OpenAPI yoluna (`/a/{id}`) çevirir. */
function toOpenApiPath(path: string): string {
  return path.replace(/:([A-Za-z]+)/g, '{$1}');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

describe('OpenAPI dokümanı', () => {
  const document = buildOpenApiDocument();

  it('OpenAPI 3.1 şemasına göre geçerlidir', async () => {
    const validator = new Validator();
    const result = await validator.validate(document);
    expect(result.errors).toBeUndefined();
    expect(result.valid).toBe(true);
    expect(validator.version).toBe('3.1');
  });

  it('tüm $ref değerleri tanımlı bileşenlere işaret eder', () => {
    const components = document.components;
    const schemas = isRecord(components) && isRecord(components.schemas) ? components.schemas : {};
    const prefix = '#/components/schemas/';
    const refs = [...collectRefs(document)];
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      // Bileşen içi göreli başvurular (örn. `#/$defs/...`) z.toJSONSchema tarafından üretilmez.
      expect(ref.startsWith(prefix), ref).toBe(true);
      expect(Object.hasOwn(schemas, ref.slice(prefix.length)), ref).toBe(true);
    }
  });

  it('uygulamadaki her uç dokümanda yer alır ve tersi', () => {
    const paths = isRecord(document.paths) ? document.paths : {};
    const documented = new Set(
      Object.entries(paths).flatMap(([path, item]) =>
        Object.keys(isRecord(item) ? item : {}).map((method) => `${method.toUpperCase()} ${path}`),
      ),
    );
    const routed = new Set(
      testServer()
        .routes.filter((route) => route.method !== 'ALL')
        .map((route) => `${route.method} ${toOpenApiPath(route.path)}`),
    );
    expect([...routed].sort()).toEqual([...documented].sort());
  });

  it('operationId değerleri benzersizdir', () => {
    const paths = isRecord(document.paths) ? document.paths : {};
    const ids = Object.values(paths).flatMap((item) =>
      Object.values(isRecord(item) ? item : {}).map((operation) =>
        isRecord(operation) ? operation.operationId : undefined,
      ),
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('snapshot ile aynıdır (API sözleşmesindeki değişiklikler bilinçli yapılmalıdır)', async () => {
    await expect(`${JSON.stringify(document, null, 2)}\n`).toMatchFileSnapshot(
      './__snapshots__/openapi.json',
    );
  });
});
