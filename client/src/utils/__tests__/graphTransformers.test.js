import { describe, it, expect } from 'vitest';
import {
  transformGraphResponse,
  buildDeterministicEdgeId,
  mapSimilarityVisualMetrics,
  NODE_TYPES,
  EDGE_TYPES,
} from '../graphTransformers.js';

describe('graphTransformers', () => {
  it('handles null, empty, and malformed payloads safely', () => {
    expect(transformGraphResponse(null)).toEqual({
      elements: [],
      nodes: [],
      edges: [],
      stats: {
        totalNodes: 0,
        paperNodes: 0,
        externalNodes: 0,
        topicNodes: 0,
        totalEdges: 0,
        citationEdges: 0,
        topicEdges: 0,
        semanticEdges: 0,
      },
      meta: null,
      centerPaperId: null,
    });

    const malformed = transformGraphResponse({
      nodes: [null, {}, { id: 'paper:1', type: 'paper', data: {} }],
      edges: [null, { source: 'paper:1', target: 'paper:missing' }],
    });

    expect(malformed.nodes).toHaveLength(1);
    expect(malformed.edges).toHaveLength(0);
  });

  it('transforms paper, external_paper, and topic nodes and all three edge types accurately', () => {
    const payload = {
      centerPaperId: 'p1',
      nodes: [
        {
          id: 'paper:p1',
          type: 'paper',
          entityId: 'p1',
          isCenter: true,
          hop: 0,
          relationsPresent: ['cites', 'topic', 'semantic'],
          data: { id: 'p1', title: 'Attention Is All You Need', year: 2017, authors: ['Vaswani'] },
        },
        {
          id: 'ext:doi:10.1000/ref1',
          type: 'external_paper',
          entityId: null,
          data: {
            externalKey: 'doi:10.1000/ref1',
            doi: '10.1000/ref1',
            title: 'Sequence to Sequence Learning with Neural Networks That Have Very Long Titles',
            year: 2014,
          },
        },
        {
          id: 'topic:t1',
          type: 'topic',
          entityId: 't1',
          data: { id: 't1', name: 'Transformers', color: '#2563eb', linkedPaperCount: 4 },
        },
        {
          id: 'paper:p2',
          type: 'paper',
          entityId: 'p2',
          isCenter: false,
          hop: 1,
          similarityScore: 0.84,
          relationsPresent: ['semantic'],
          data: { id: 'p2', title: 'BERT', year: 2018 },
        },
      ],
      edges: [
        {
          id: 'edge-c1',
          type: 'cites',
          direction: 'directed',
          source: 'paper:p1',
          target: 'ext:doi:10.1000/ref1',
          resolution: 'external',
          persisted: true,
          score: null,
          provenance: { source: 'openalex', externalId: 'W123' },
        },
        {
          id: 'edge-t1',
          type: 'topic_membership',
          direction: 'directed',
          source: 'paper:p1',
          target: 'topic:t1',
          resolution: 'topic',
          persisted: true,
          score: null,
        },
        {
          id: 'sem:p1:p2',
          type: 'semantic_similarity',
          direction: 'undirected',
          source: 'paper:p1',
          target: 'paper:p2',
          resolution: 'computed',
          persisted: false,
          score: 0.84,
        },
      ],
      meta: { truncated: false },
    };

    const result = transformGraphResponse(payload);

    expect(result.centerPaperId).toBe('p1');
    expect(result.stats).toEqual({
      totalNodes: 4,
      paperNodes: 2,
      externalNodes: 1,
      topicNodes: 1,
      totalEdges: 3,
      citationEdges: 1,
      topicEdges: 1,
      semanticEdges: 1,
    });

    const centerNode = result.nodes.find((n) => n.data.id === 'paper:p1');
    expect(centerNode.data.isCenter).toBe(true);
    expect(centerNode.data.nodeType).toBe(NODE_TYPES.PAPER);
    expect(centerNode.data.label).toBe('Attention Is All You Need (2017)');

    const extNode = result.nodes.find((n) => n.data.id === 'ext:doi:10.1000/ref1');
    expect(extNode.data.nodeType).toBe(NODE_TYPES.EXTERNAL_PAPER);
    expect(extNode.data.label.endsWith('… (2014)')).toBe(true);

    const topicNode = result.nodes.find((n) => n.data.id === 'topic:t1');
    expect(topicNode.data.nodeType).toBe(NODE_TYPES.TOPIC);
    expect(topicNode.data.label).toBe('#Transformers');
    expect(topicNode.data.topicColor).toBe('#2563eb');

    const semEdge = result.edges.find((e) => e.data.id === 'sem:p1:p2');
    expect(semEdge.data.edgeType).toBe(EDGE_TYPES.SEMANTIC_SIMILARITY);
    expect(semEdge.data.direction).toBe('undirected');
    expect(semEdge.data.scorePercent).toBe('84%');
    expect(semEdge.data.lineWidth).toBeGreaterThan(3);
  });

  it('generates deterministic edge IDs when backend omits id and deduplicates repeated entries', () => {
    const idA = buildDeterministicEdgeId(
      { type: 'cites', source: 'paper:1', target: 'paper:2', resolution: 'internal' },
      0
    );
    const idB = buildDeterministicEdgeId(
      { type: 'cites', source: 'paper:1', target: 'paper:2', resolution: 'internal' },
      0
    );
    expect(idA).toBe(idB);
    expect(idA).toContain('client-edge:cites:paper:1->paper:2'.replace('->', ':'));

    const payload = {
      nodes: [
        { id: 'paper:1', type: 'paper', data: { title: 'A' } },
        { id: 'paper:1', type: 'paper', data: { title: 'A duplicate' } },
        { id: 'paper:2', type: 'paper', data: { title: 'B' } },
      ],
      edges: [
        { type: 'cites', source: 'paper:1', target: 'paper:2' },
        { id: 'dup', type: 'cites', source: 'paper:2', target: 'paper:1' },
        { id: 'dup', type: 'cites', source: 'paper:2', target: 'paper:1' },
      ],
    };

    const result = transformGraphResponse(payload);
    expect(result.nodes).toHaveLength(2);
    expect(result.edges).toHaveLength(2);
    expect(result.edges[0].data.id).toBe('client-edge:cites:paper:1:paper:2:default:0');
  });

  it('clamps out-of-range semantic scores cleanly for visual metrics', () => {
    expect(mapSimilarityVisualMetrics(-0.4)).toEqual({ width: 1.5, opacity: 0.45, scorePercent: '-40%' });
    expect(mapSimilarityVisualMetrics(1)).toEqual({ width: 4.5, opacity: 0.95, scorePercent: '100%' });
    expect(mapSimilarityVisualMetrics(null)).toEqual({ width: 2, opacity: 0.75, scorePercent: null });
  });
});
