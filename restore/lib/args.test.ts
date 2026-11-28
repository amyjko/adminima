import { describe, expect, it } from 'vitest';
import { connectionFrom, parse, parseIds } from './args.js';

const argv = (...args: string[]) => ['node', 'restore.js', ...args];
const allowed = new Set(['source', 'target', 'target-env', 'org', 'id', 'apply', 'limit']);

describe('parse', () => {
	it('reads values, booleans and repeatable flags', () => {
		expect(
			parse(
				argv('--source', 'a.json', '--apply', '--org', 'x', '--org', 'y', '--limit', '5'),
				allowed
			)
		).toEqual({ source: 'a.json', apply: true, org: ['x', 'y'], limit: '5' });
	});

	it('refuses anything it does not recognise', () => {
		expect(() => parse(argv('--sauce', 'a'), allowed)).toThrow('unknown option "--sauce"');
		expect(() => parse(argv('stray'), allowed)).toThrow('unexpected argument "stray"');
	});

	it('refuses a flag missing its value, including when the next thing is another flag', () => {
		expect(() => parse(argv('--source'), allowed)).toThrow('--source needs a value');
		expect(() => parse(argv('--source', '--apply'), allowed)).toThrow('--source needs a value');
	});

	it('refuses a single-valued flag given twice', () => {
		expect(() => parse(argv('--source', 'a', '--source', 'b'), allowed)).toThrow(
			'--source was given more than once'
		);
	});
});

describe('connectionFrom', () => {
	it('never infers a connection', () => {
		expect(() => connectionFrom({}, 'target')).toThrow('--target or --target-env is required');
	});

	it('refuses both forms at once', () => {
		expect(() => connectionFrom({ target: 'a', 'target-env': 'B' }, 'target')).toThrow('not both');
	});

	it('reads the named environment variable, and refuses one that is unset', () => {
		process.env.RESTORE_TEST_TARGET = 'postgres://local';
		expect(connectionFrom({ 'target-env': 'RESTORE_TEST_TARGET' }, 'target')).toBe(
			'postgres://local'
		);
		delete process.env.RESTORE_TEST_TARGET;
		expect(() => connectionFrom({ 'target-env': 'RESTORE_TEST_TARGET' }, 'target')).toThrow(
			'is not set'
		);
	});
});

describe('parseIds', () => {
	it('groups ids by table', () => {
		expect(parseIds(['roles:a', 'roles:b', 'hows:c'])).toEqual({ roles: ['a', 'b'], hows: ['c'] });
		expect(parseIds(undefined)).toEqual({});
	});

	it('refuses an id with no table, no id, or more than one separator', () => {
		expect(() => parseIds(['roles'])).toThrow('table:uuid');
		expect(() => parseIds([':a'])).toThrow('table:uuid');
		// Silently keeping only the middle part would scope a restore to the wrong row.
		expect(() => parseIds(['roles:a:b'])).toThrow('table:uuid');
	});
});
