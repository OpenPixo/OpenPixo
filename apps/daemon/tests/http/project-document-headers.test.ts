import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { expect, it } from 'vitest';
import { setDocumentRestrictions, setRawProjectHeaders } from '../../src/http/project-document-headers.js';

it('sets an opaque sandbox on project documents without disabling local scripts and downloads', () => {
  const response = new ServerResponse(new IncomingMessage(new Socket()));
  setRawProjectHeaders(response);
  const sandbox = String(response.getHeader('content-security-policy')).split(';')[0]!;
  expect(sandbox.split(' ')).toEqual(['sandbox', 'allow-scripts', 'allow-forms', 'allow-downloads']);
  expect(response.getHeader('x-content-type-options')).toBe('nosniff');
  expect(response.getHeader('permissions-policy')).toContain('camera=()');
  expect(response.getHeader('permissions-policy')).toContain('microphone=()');
});

it('leaves a more restrictive preview policy intact when setting device restrictions', () => {
  const response = new ServerResponse(new IncomingMessage(new Socket()));
  response.setHeader('content-security-policy', 'sandbox');
  setDocumentRestrictions(response);
  expect(response.getHeader('content-security-policy')).toBe('sandbox');
  expect(response.getHeader('permissions-policy')).toContain('display-capture=()');
});
