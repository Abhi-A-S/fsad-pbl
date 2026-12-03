import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import DashboardPage from '../DashboardPage.jsx';
import { renderWithProviders } from '../../test/test-utils.jsx';
import { paperApi } from '../../services/paperApi.js';
import { collectionApi } from '../../services/collectionApi.js';
import { authApi } from '../../services/authApi.js';

vi.mock('../../services/paperApi.js', () => ({
  paperApi: {
    getPapers: vi.fn(),
    searchPapers: vi.fn(),
    semanticSearchPapers: vi.fn(),
    lookupDoi: vi.fn(),
    createPaper: vi.fn(),
    getPaper: vi.fn(),
    updatePaper: vi.fn(),
    deletePaper: vi.fn(),
  },
}));

vi.mock('../../services/collectionApi.js', () => ({
  collectionApi: {
    getCollections: vi.fn(),
    createCollection: vi.fn(),
    addPaperToCollection: vi.fn(),
    removePaperFromCollection: vi.fn(),
  },
}));

vi.mock('../../services/authApi.js', () => ({
  authApi: {
    getCurrentUser: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
  },
}));

describe('DashboardPage (Workspace Overview)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authApi.getCurrentUser.mockResolvedValue({
      user: { id: 'u1', email: 'scholar@institution.edu', displayName: 'Ada Lovelace' },
    });
  });

  it('uses pagination.total for total cataloged publications and renders recent papers', async () => {
    paperApi.getPapers.mockResolvedValueOnce({
      papers: [
        {
          id: 'p1',
          title: 'Attention Is All You Need',
          authors: ['Ashish Vaswani', 'Noam Shazeer'],
          year: 2017,
          doi: '10.48550/arxiv.1706.03762',
          arxivId: '1706.03762',
          tags: ['transformers'],
        },
        {
          id: 'p2',
          title: 'Deep Residual Learning',
          authors: ['Kaiming He'],
          year: 2016,
          doi: '10.1109/cvpr.2016.90',
        },
      ],
      pagination: { page: 1, limit: 10, total: 24, totalPages: 3 },
    });
    collectionApi.getCollections.mockResolvedValueOnce({
      collections: [
        { id: 'c1', name: 'DL Classics', papers: ['p1'] },
      ],
    });

    renderWithProviders(<DashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('Attention Is All You Need')).toBeInTheDocument();
    });

    expect(screen.getByText('24')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view all \(24\)/i })).toHaveAttribute(
      'href',
      '/library'
    );
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('arXiv: 1706.03762')).toBeInTheDocument();
    expect(screen.queryByText(/keywords indexed/i)).not.toBeInTheDocument();
  });

  it('renders helpful empty state with import CTA when library is empty', async () => {
    paperApi.getPapers.mockResolvedValueOnce({
      papers: [],
      pagination: { page: 1, limit: 10, total: 0, totalPages: 0 },
    });
    collectionApi.getCollections.mockResolvedValueOnce({ collections: [] });

    renderWithProviders(<DashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('No publications cataloged yet')).toBeInTheDocument();
    });

    expect(screen.getByRole('link', { name: /import your first paper/i })).toHaveAttribute(
      'href',
      '/import'
    );
  });
});
