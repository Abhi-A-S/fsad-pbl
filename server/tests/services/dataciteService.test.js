import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  DataCiteError,
  fetchDoiRegistrationAgency,
  extractArxivId,
  parseDataCiteDateInfo,
  parseDataCiteResponse,
  fetchDataCiteMetadata,
  parseArxivAtomResponse,
  fetchArxivMetadata,
} from '../../src/services/dataciteService.js';

describe('DataCite, doiRA & arXiv Service Unit Tests', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('fetchDoiRegistrationAgency', () => {
    it('resolves Crossref, DataCite, and other registration agencies from doiRA', async () => {
      globalThis.fetch = async (url) => {
        if (url.includes('10.48550/arxiv.1706.03762')) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ DOI: '10.48550/arXiv.1706.03762', RA: 'DataCite' }],
          };
        }
        if (url.includes('10.1038/nature14539')) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ DOI: '10.1038/nature14539', RA: 'Crossref' }],
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => [{ DOI: '10.1400/1234', RA: 'mEDRA' }],
        };
      };

      assert.deepStrictEqual(
        await fetchDoiRegistrationAgency('https://doi.org/10.48550/arXiv.1706.03762'),
        { status: 'resolved', agency: 'DataCite' }
      );
      assert.deepStrictEqual(await fetchDoiRegistrationAgency('10.1038/nature14539'), {
        status: 'resolved',
        agency: 'Crossref',
      });
      assert.deepStrictEqual(await fetchDoiRegistrationAgency('10.1400/1234'), {
        status: 'resolved',
        agency: 'mEDRA',
      });
    });

    it('returns not_found when doiRA reports DOI does not exist or returns 404', async () => {
      globalThis.fetch = async (url) => {
        if (url.includes('10.9999/missing')) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ DOI: '10.9999/missing', status: 'DOI does not exist' }],
          };
        }
        return { ok: false, status: 404 };
      };

      assert.deepStrictEqual(await fetchDoiRegistrationAgency('10.9999/missing'), {
        status: 'not_found',
        agency: null,
      });
      assert.deepStrictEqual(await fetchDoiRegistrationAgency('10.9999/other'), {
        status: 'not_found',
        agency: null,
      });
    });

    it('returns unavailable on timeout, network failure, 5xx, or malformed JSON', async () => {
      globalThis.fetch = async () => {
        const err = new Error('Timeout');
        err.name = 'TimeoutError';
        throw err;
      };
      assert.deepStrictEqual(await fetchDoiRegistrationAgency('10.1038/nature14539'), {
        status: 'unavailable',
        agency: null,
      });

      globalThis.fetch = async () => ({ ok: false, status: 503 });
      assert.deepStrictEqual(await fetchDoiRegistrationAgency('10.1038/nature14539'), {
        status: 'unavailable',
        agency: null,
      });

      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Bad JSON');
        },
      });
      assert.deepStrictEqual(await fetchDoiRegistrationAgency('10.1038/nature14539'), {
        status: 'unavailable',
        agency: null,
      });
    });

    it('throws 400 DataCiteError on invalid DOI syntax without fetching', async () => {
      let called = false;
      globalThis.fetch = async () => {
        called = true;
      };
      await assert.rejects(
        () => fetchDoiRegistrationAgency('not-a-valid-doi'),
        (err) => err instanceof DataCiteError && err.statusCode === 400
      );
      assert.strictEqual(called, false);
    });
  });

  describe('extractArxivId & parseDataCiteResponse', () => {
    it('extracts arXiv identifiers from DataCite attributes, DOIs, and URLs', () => {
      assert.strictEqual(
        extractArxivId({
          attributes: { identifiers: [{ identifier: 'arXiv:1706.03762', identifierType: 'arXiv' }] },
        }),
        '1706.03762'
      );
      assert.strictEqual(
        extractArxivId({
          attributes: { alternateIdentifiers: [{ alternateIdentifier: '2301.00001', alternateIdentifierType: 'arXiv' }] },
        }),
        '2301.00001'
      );
      assert.strictEqual(
        extractArxivId({ normalizedDoi: '10.48550/arxiv.1706.03762' }),
        '1706.03762'
      );
      assert.strictEqual(
        extractArxivId({ url: 'https://arxiv.org/pdf/1706.03762.pdf' }),
        '1706.03762'
      );
      assert.strictEqual(
        extractArxivId({ normalizedDoi: '10.5281/zenodo.3509134' }),
        ''
      );
    });

    it('maps complete DataCite arXiv payload including full date, authors, abstract, and arxivId', () => {
      const payload = {
        data: {
          id: '10.48550/arxiv.1706.03762',
          type: 'dois',
          attributes: {
            doi: '10.48550/arxiv.1706.03762',
            identifiers: [{ identifier: '1706.03762', identifierType: 'arXiv' }],
            titles: [{ title: 'Attention Is All You Need' }],
            creators: [
              { givenName: 'Ashish', familyName: 'Vaswani', nameType: 'Personal' },
              { name: 'Shazeer, Noam', nameType: 'Personal' },
              { name: 'Google Brain Team', nameType: 'Organizational' },
            ],
            descriptions: [
              { description: '15 pages, 5 figures', descriptionType: 'Other' },
              {
                description: '<p>The dominant sequence &amp; transduction models.</p>',
                descriptionType: 'Abstract',
              },
            ],
            dates: [
              { date: '2023-08-02T00:41:18Z', dateType: 'Submitted', dateInformation: 'v7' },
              { date: '2017-06-12T17:57:34Z', dateType: 'Submitted', dateInformation: 'v1' },
              { date: '2017', dateType: 'Issued' },
            ],
            publicationYear: 2017,
            publisher: 'arXiv',
            container: { title: '' },
            url: 'https://arxiv.org/abs/1706.03762',
          },
        },
      };

      const parsed = parseDataCiteResponse(payload, '10.48550/arxiv.1706.03762');
      assert.strictEqual(parsed.title, 'Attention Is All You Need');
      assert.deepStrictEqual(parsed.authors, [
        'Ashish Vaswani',
        'Noam Shazeer',
        'Google Brain Team',
      ]);
      assert.strictEqual(parsed.abstract, 'The dominant sequence & transduction models.');
      assert.strictEqual(parsed.doi, '10.48550/arxiv.1706.03762');
      assert.strictEqual(parsed.arxivId, '1706.03762');
      assert.strictEqual(parsed.year, 2017);
      assert.strictEqual(parsed.publicationDate, new Date(Date.UTC(2017, 5, 12)).toISOString());
      assert.strictEqual(parsed.publisher, 'arXiv');
      assert.strictEqual(parsed.url, 'https://arxiv.org/abs/1706.03762');
    });

    it('handles DataCite publisher object and falls back gracefully on minimal fields', () => {
      const minimal = parseDataCiteResponse(
        {
          data: {
            attributes: {
              titles: [{ title: 'Zenodo Dataset' }],
              creators: [{ name: 'The pandas development team' }],
              publicationYear: 2020,
              publisher: { name: 'Zenodo' },
            },
          },
        },
        '10.5281/zenodo.3509134'
      );

      assert.strictEqual(minimal.title, 'Zenodo Dataset');
      assert.deepStrictEqual(minimal.authors, ['The pandas development team']);
      assert.strictEqual(minimal.publisher, 'Zenodo');
      assert.strictEqual(minimal.year, 2020);
      assert.strictEqual(minimal.abstract, '');
      assert.strictEqual(minimal.arxivId, undefined);
      assert.strictEqual(minimal.url, 'https://doi.org/10.5281/zenodo.3509134');

      assert.deepStrictEqual(parseDataCiteDateInfo(null), { year: null, publicationDate: null });
    });

    it('throws 502 when DataCite response omits data.attributes', () => {
      assert.throws(
        () => parseDataCiteResponse({}, '10.48550/arxiv.1706.03762'),
        (err) => err instanceof DataCiteError && err.statusCode === 502
      );
    });
  });

  describe('fetchDataCiteMetadata', () => {
    it('maps 404, 429, 503, timeout, network, and malformed JSON errors cleanly', async () => {
      globalThis.fetch = async () => ({ ok: false, status: 404 });
      await assert.rejects(
        () => fetchDataCiteMetadata('10.48550/arxiv.9999.99999'),
        (err) => err instanceof DataCiteError && err.statusCode === 404
      );

      globalThis.fetch = async () => ({ ok: false, status: 429 });
      await assert.rejects(
        () => fetchDataCiteMetadata('10.48550/arxiv.1706.03762'),
        (err) => err instanceof DataCiteError && err.statusCode === 429
      );

      globalThis.fetch = async () => ({ ok: false, status: 503 });
      await assert.rejects(
        () => fetchDataCiteMetadata('10.48550/arxiv.1706.03762'),
        (err) => err instanceof DataCiteError && err.statusCode === 502
      );

      globalThis.fetch = async () => {
        const err = new Error('Timed out');
        err.name = 'TimeoutError';
        throw err;
      };
      await assert.rejects(
        () => fetchDataCiteMetadata('10.48550/arxiv.1706.03762'),
        (err) => err instanceof DataCiteError && err.statusCode === 504
      );

      globalThis.fetch = async () => {
        throw new TypeError('Network failure');
      };
      await assert.rejects(
        () => fetchDataCiteMetadata('10.48550/arxiv.1706.03762'),
        (err) => err instanceof DataCiteError && err.statusCode === 502
      );

      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Malformed');
        },
      });
      await assert.rejects(
        () => fetchDataCiteMetadata('10.48550/arxiv.1706.03762'),
        (err) => err instanceof DataCiteError && err.statusCode === 502
      );
    });
  });

  describe('parseArxivAtomResponse & fetchArxivMetadata', () => {
    it('parses Atom XML entry for title, authors, abstract, published date, journal_ref, and URL', async () => {
      const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
        <entry>
          <id>http://arxiv.org/abs/1706.03762v7</id>
          <published>2017-06-12T17:57:34Z</published>
          <title>Attention Is All
            You Need</title>
          <summary>The dominant sequence &amp; transduction models.</summary>
          <author><name>Ashish Vaswani</name></author>
          <author><name>Noam Shazeer</name></author>
          <arxiv:journal_ref>NeurIPS 2017</arxiv:journal_ref>
        </entry>
      </feed>`;

      globalThis.fetch = async (url) => {
        assert.ok(url.includes('export.arxiv.org/api/query?id_list=1706.03762'));
        return {
          ok: true,
          status: 200,
          text: async () => atomXml,
        };
      };

      const parsed = await fetchArxivMetadata('1706.03762');
      assert.strictEqual(parsed.title, 'Attention Is All You Need');
      assert.deepStrictEqual(parsed.authors, ['Ashish Vaswani', 'Noam Shazeer']);
      assert.strictEqual(parsed.abstract, 'The dominant sequence & transduction models.');
      assert.strictEqual(parsed.year, 2017);
      assert.strictEqual(parsed.publicationDate, new Date(Date.UTC(2017, 5, 12)).toISOString());
      assert.strictEqual(parsed.venue, 'NeurIPS 2017');
      assert.strictEqual(parsed.url, 'https://arxiv.org/abs/1706.03762');
    });

    it('throws 404 when arXiv feed has no entry and 504 on timeout', async () => {
      assert.throws(
        () => parseArxivAtomResponse('<feed></feed>', '9999.99999'),
        (err) => err instanceof DataCiteError && err.statusCode === 404
      );

      globalThis.fetch = async () => {
        const err = new Error('Timeout');
        err.name = 'TimeoutError';
        throw err;
      };
      await assert.rejects(
        () => fetchArxivMetadata('1706.03762'),
        (err) => err instanceof DataCiteError && err.statusCode === 504
      );
    });

    it('handles trailing slashes, full URLs in DataCite identifiers, host validation, and rejects arbitrary strings', () => {
      assert.strictEqual(
        extractArxivId({ url: 'https://arxiv.org/abs/1706.03762/' }),
        '1706.03762'
      );
      assert.strictEqual(
        extractArxivId({
          attributes: {
            identifiers: [{ identifierType: 'arXiv', identifier: 'https://arxiv.org/abs/1706.03762/' }],
          },
        }),
        '1706.03762'
      );
      assert.strictEqual(extractArxivId({ url: 'https://notarxiv.org/abs/1706.03762' }), '');
      assert.strictEqual(
        extractArxivId({
          attributes: {
            identifiers: [{ identifierType: 'arXiv', identifier: 'not-an-arxiv-id' }],
          },
        }),
        ''
      );
    });

    it('rejects invalid calendar dates instead of rolling them over', () => {
      const invalidDate = parseDataCiteDateInfo({
        dates: [{ dateType: 'Submitted', date: '2017-02-30' }],
        publicationYear: 2017,
      });
      assert.strictEqual(invalidDate.year, 2017);
      assert.strictEqual(invalidDate.publicationDate, new Date(Date.UTC(2017, 0, 1)).toISOString());

      const invalidOnlyDate = parseDataCiteDateInfo({
        dates: [{ dateType: 'Submitted', date: '2021-13-01' }],
      });
      assert.strictEqual(invalidOnlyDate.year, null);
      assert.strictEqual(invalidOnlyDate.publicationDate, null);
    });

    it('parses Atom XML entry attributes, inner markup, and numeric entities safely', () => {
      const xml = `
        <feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
          <entry xml:lang="en">
            <id>http://arxiv.org/abs/1706.03762v2</id>
            <published>2017-06-12T17:57:34Z</published>
            <title>Attention Is <em>All</em> You Need &#8212; Revised</title>
            <summary><p>Model&#8217;s summary &#x2014; tested.</p></summary>
            <author xml:id="a1"><name>Ashish Vaswani</name></author>
          </entry>
        </feed>
      `;
      const parsed = parseArxivAtomResponse(xml, '1706.03762');
      assert.strictEqual(parsed.title, 'Attention Is All You Need \u2014 Revised');
      assert.strictEqual(parsed.abstract, 'Model\u2019s summary \u2014 tested.');
      assert.deepStrictEqual(parsed.authors, ['Ashish Vaswani']);
      assert.strictEqual(parsed.url, 'https://arxiv.org/abs/1706.03762');
    });
  });
});
