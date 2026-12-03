import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Routes, Route } from 'react-router-dom';
import PaperDetailPage from '../PaperDetailPage.jsx';
import { renderWithProviders } from '../../test/test-utils.jsx';
import { paperApi } from '../../services/paperApi.js';
import { topicApi } from '../../services/topicApi.js';
import { collectionApi } from '../../services/collectionApi.js';
import { authApi } from '../../services/authApi.js';

vi.mock('../../services/paperApi.js', () => ({
  paperApi: {
    getPapers: vi.fn(),
    searchPapers: vi.fn(),
    lookupDoi: vi.fn(),
    createPaper: vi.fn(),
    getPaper: vi.fn(),
    updatePaper: vi.fn(),
    deletePaper: vi.fn(),
    getEnrichSuggestions: vi.fn(),
    retryPaperEmbedding: vi.fn(),
    getPaperCitations: vi.fn(),
    extractPaperCitations: vi.fn(),
    addPaperCitation: vi.fn(),
    removePaperCitation: vi.fn(),
  },
}));

vi.mock('../../services/topicApi.js', () => ({
  topicApi: {
    getTopics: vi.fn(),
    getPaperTopics: vi.fn(),
    addPaperToTopic: vi.fn(),
    removePaperFromTopic: vi.fn(),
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

const mockPaper = {
  id: 'paper-123',
  title: 'Generative Adversarial Nets',
  authors: ['Ian Goodfellow', 'Jean Pouget-Abadie', 'Mehdi Mirza', 'Bing Xu'],
  abstract: 'We propose a new framework for estimating generative models via an adversarial process.',
  year: 2014,
  publicationDate: '2014-06-10T00:00:00.000Z',
  doi: '10.48550/arxiv.1406.2661',
  venue: 'NeurIPS',
  publisher: 'Curran Associates, Inc.',
  url: 'https://arxiv.org/abs/1406.2661',
  tags: ['generative-models', 'gan', 'deep-learning'],
  collections: ['col-1'],
  createdAt: '2024-01-15T10:00:00.000Z',
};

const mockCollections = [
  {
    id: 'col-1',
    name: 'Deep Learning Milestones',
    description: 'Landmark deep learning papers',
    papers: ['paper-123'],
  },
  {
    id: 'col-2',
    name: 'Unsupervised Learning',
    description: 'Generative and self-supervised methods',
    papers: [],
  },
];

function renderPaperDetail(paperId = 'paper-123') {
  return renderWithProviders(
    <Routes>
      <Route path="/library/:id" element={<PaperDetailPage />} />
      <Route path="/library" element={<div>Library Route Content</div>} />
    </Routes>,
    { route: `/library/${paperId}` }
  );
}

describe('PaperDetailPage (Publication Dossier)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authApi.getCurrentUser.mockResolvedValue({
      user: { id: 'u1', email: 'scholar@institution.edu', displayName: 'Scholar One' },
    });
    paperApi.getPapers.mockResolvedValue({ papers: [mockPaper], pagination: { total: 1 } });
    collectionApi.getCollections.mockResolvedValue({ collections: mockCollections });
    paperApi.getPaper.mockResolvedValue({ paper: mockPaper });
    paperApi.deletePaper.mockResolvedValue({ success: true });
    topicApi.getPaperTopics.mockResolvedValue({ topics: [] });
    topicApi.getTopics.mockResolvedValue({ topics: [] });
    topicApi.addPaperToTopic.mockResolvedValue({ membership: { id: 'edge-1' }, created: true });
    topicApi.removePaperFromTopic.mockResolvedValue({ deletedCount: 1 });
    collectionApi.addPaperToCollection.mockResolvedValue({
      collection: { ...mockCollections[1], papers: ['paper-123'] },
    });
    collectionApi.removePaperFromCollection.mockResolvedValue({
      collection: { ...mockCollections[0], papers: [] },
    });
    paperApi.getEnrichSuggestions.mockResolvedValue({
      paperId: 'paper-123',
      status: 'ready',
      matchedWork: {
        id: 'https://openalex.org/W2146529362',
        openAlexId: 'W2146529362',
        doi: '10.48550/arxiv.1406.2661',
        title: 'Generative Adversarial Nets',
        authors: ['Ian J. Goodfellow', 'Jean Pouget-Abadie'],
        year: 2014,
        venue: 'NeurIPS',
      },
      suggestions: [
        {
          field: 'publisher',
          currentValue: '',
          suggestedValue: 'Neural Information Processing Systems Foundation',
          type: 'add',
        },
      ],
    });
  });

  it('renders loading state while retrieving publication metadata', async () => {
    let resolvePaper;
    paperApi.getPaper.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePaper = resolve;
      })
    );

    renderPaperDetail();

    expect(screen.getByText(/loading publication record/i)).toBeInTheDocument();
    expect(screen.getByText(/retrieving publication metadata\.\.\./i)).toBeInTheDocument();

    resolvePaper({ paper: mockPaper });
  });

  it('renders 404 fallback when paper is not found', async () => {
    const err404 = new Error('Publication not found');
    err404.status = 404;
    paperApi.getPaper.mockRejectedValueOnce(err404);

    renderPaperDetail('missing-id');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /publication not found/i })).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: /return to library/i })).toBeInTheDocument();
  });

  it('renders error banner when server error occurs', async () => {
    paperApi.getPaper.mockRejectedValueOnce(new Error('MongoDB cluster unavailable'));

    renderPaperDetail();

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /error loading publication/i })).toBeInTheDocument();
    });

    expect(screen.getByText(/mongodb cluster unavailable/i)).toBeInTheDocument();
  });

  it('renders complete paper bibliographic metadata, abstract, and tags', async () => {
    renderPaperDetail();

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
    });

    expect(screen.getByText(/Ian Goodfellow, Jean Pouget-Abadie, Mehdi Mirza, Bing Xu/i)).toBeInTheDocument();
    expect(screen.getByText('2014')).toBeInTheDocument();
    expect(screen.getByText('DOI: 10.48550/arxiv.1406.2661')).toBeInTheDocument();
    expect(screen.getByText(/Published in: NeurIPS/i)).toBeInTheDocument();
    expect(screen.getByText(/Publisher: Curran Associates, Inc\./i)).toBeInTheDocument();
    expect(screen.getByText(/We propose a new framework for estimating generative models/i)).toBeInTheDocument();
    expect(screen.getByText('#generative-models')).toBeInTheDocument();
    expect(screen.getByText('#gan')).toBeInTheDocument();
    expect(screen.getByText('#deep-learning')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view original source/i })).toHaveAttribute(
      'href',
      'https://arxiv.org/abs/1406.2661'
    );
  });

  it('renders assigned collection badge and allows one-click removal', async () => {
    const user = userEvent.setup();
    renderPaperDetail();

    await waitFor(() => {
      expect(screen.getByText('Deep Learning Milestones')).toBeInTheDocument();
    });

    const removeBtn = screen.getByRole('button', { name: /remove from collection/i });
    await user.click(removeBtn);

    await waitFor(() => {
      expect(collectionApi.removePaperFromCollection).toHaveBeenCalledWith('col-1', 'paper-123');
    });
  });

  it('opens collection management modal and toggles collection membership', async () => {
    const user = userEvent.setup();
    renderPaperDetail();

    await waitFor(() => {
      expect(screen.getByText('Deep Learning Milestones')).toBeInTheDocument();
    });

    // Open manage collections modal
    const manageBtn = screen.getByRole('button', { name: /manage collections/i });
    await user.click(manageBtn);

    expect(screen.getByRole('heading', { name: /organize collections/i })).toBeInTheDocument();
    expect(screen.getByText('Unsupervised Learning')).toBeInTheDocument();

    // Click on unassigned collection "Unsupervised Learning" to assign
    const unassignedColBtn = screen.getByRole('button', { name: /unsupervised learning/i });
    await user.click(unassignedColBtn);

    await waitFor(() => {
      expect(collectionApi.addPaperToCollection).toHaveBeenCalledWith('col-2', 'paper-123');
    });

    // Close modal
    const doneBtn = screen.getByRole('button', { name: /done/i });
    await user.click(doneBtn);

    expect(screen.queryByRole('heading', { name: /organize collections/i })).not.toBeInTheDocument();
  });

  it('opens delete confirmation modal, deletes paper, and navigates back to library', async () => {
    const user = userEvent.setup();
    renderPaperDetail();

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
    });

    // Click Delete Paper button to open modal
    const deleteBtn = screen.getByRole('button', { name: /delete paper/i });
    await user.click(deleteBtn);

    expect(screen.getByRole('heading', { name: /delete publication/i })).toBeInTheDocument();
    expect(screen.getByText(/are you sure you want to delete/i)).toBeInTheDocument();
    expect(screen.getByText(/permanently remove this record from your library/i)).toBeInTheDocument();

    // Confirm deletion
    const confirmDeleteBtn = screen.getByRole('button', { name: /^delete$/i });
    await user.click(confirmDeleteBtn);

    await waitFor(() => {
      expect(paperApi.deletePaper).toHaveBeenCalledWith('paper-123');
    });

    await waitFor(() => {
      expect(screen.getByText('Library Route Content')).toBeInTheDocument();
    });
  });

  it('displays error in delete modal when paper deletion fails', async () => {
    paperApi.deletePaper.mockRejectedValueOnce(new Error('Failed to delete paper due to write lock'));

    const user = userEvent.setup();
    renderPaperDetail();

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
    });

    const deleteBtn = screen.getByRole('button', { name: /delete paper/i });
    await user.click(deleteBtn);

    const confirmDeleteBtn = screen.getByRole('button', { name: /^delete$/i });
    await user.click(confirmDeleteBtn);

    await waitFor(() => {
      expect(screen.getByText(/failed to delete paper due to write lock/i)).toBeInTheDocument();
    });
  });

  describe('Metadata Enrichment Workflow (P7-04B)', () => {
    const mockReadyResponse = {
      paperId: 'paper-123',
      status: 'ready',
      matchedWork: {
        id: 'https://openalex.org/W2146529362',
        openAlexId: 'W2146529362',
        doi: '10.48550/arxiv.1406.2661',
        title: 'Generative Adversarial Nets',
        authors: ['Ian J. Goodfellow', 'Jean Pouget-Abadie'],
        year: 2014,
        venue: 'Advances in Neural Information Processing Systems',
      },
      suggestions: [
        {
          field: 'publisher',
          currentValue: '',
          suggestedValue: 'Neural Information Processing Systems Foundation',
          type: 'add',
        },
        {
          field: 'venue',
          currentValue: 'NeurIPS',
          suggestedValue: 'Advances in Neural Information Processing Systems',
          type: 'update',
        },
      ],
    };

    it('renders "Enrich Metadata" button and shows loading state while fetching suggestions', async () => {
      let resolveSuggestions;
      paperApi.getEnrichSuggestions.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveSuggestions = resolve;
        })
      );

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      const enrichBtn = screen.getByRole('button', { name: /enrich metadata/i });
      expect(enrichBtn).toBeInTheDocument();
      await user.click(enrichBtn);

      expect(paperApi.getEnrichSuggestions).toHaveBeenCalledWith('paper-123', null);
      expect(screen.getByText(/connecting to openalex\.\.\./i)).toBeInTheDocument();

      resolveSuggestions(mockReadyResponse);

      await waitFor(() => {
        expect(screen.getByText(/proposed metadata changes/i)).toBeInTheDocument();
      });
    });

    it('displays ready suggestions with matched work, pre-selecting only additions and leaving updates unchecked', async () => {
      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockReadyResponse);

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /enrich metadata/i }));

      await waitFor(() => {
        expect(screen.getByText(/proposed metadata changes/i)).toBeInTheDocument();
      });

      expect(screen.getByText(/matched work: w2146529362/i)).toBeInTheDocument();
      expect(screen.getByText('New Addition')).toBeInTheDocument();
      expect(screen.getByText('Update / Alternative')).toBeInTheDocument();

      // Checkbox for 'add' field (publisher) should be checked by default
      const publisherCheckbox = screen.getByRole('checkbox', { name: /publisher/i });
      expect(publisherCheckbox).toBeChecked();

      // Checkbox for 'update' field (venue) must NOT be checked by default (non-destructive)
      const venueCheckbox = screen.getByRole('checkbox', { name: /venue/i });
      expect(venueCheckbox).not.toBeChecked();

      expect(screen.getByText('1 selected')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /apply 1 selected change/i })).toBeInTheDocument();
    });

    it('allows toggling field selection and updating selected count', async () => {
      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockReadyResponse);

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /enrich metadata/i }));

      await waitFor(() => {
        expect(screen.getByText(/proposed metadata changes/i)).toBeInTheDocument();
      });

      const venueCheckbox = screen.getByRole('checkbox', { name: /venue/i });
      await user.click(venueCheckbox);

      expect(venueCheckbox).toBeChecked();
      expect(screen.getByText('2 selected')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /apply 2 selected changes/i })).toBeInTheDocument();

      // Uncheck publisher
      const publisherCheckbox = screen.getByRole('checkbox', { name: /publisher/i });
      await user.click(publisherCheckbox);

      expect(publisherCheckbox).not.toBeChecked();
      expect(screen.getByText('1 selected')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /apply 1 selected change/i })).toBeInTheDocument();
    });

    it('submits only selected changes through updatePaper and refreshes paper view', async () => {
      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockReadyResponse);
      const updatedPaper = {
        ...mockPaper,
        publisher: 'Neural Information Processing Systems Foundation',
      };
      paperApi.updatePaper.mockResolvedValueOnce({ paper: updatedPaper });

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /enrich metadata/i }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /apply 1 selected change/i })).toBeInTheDocument();
      });

      // Click Apply (only publisher is checked by default)
      await user.click(screen.getByRole('button', { name: /apply 1 selected change/i }));

      await waitFor(() => {
        expect(paperApi.updatePaper).toHaveBeenCalledWith('paper-123', {
          publisher: 'Neural Information Processing Systems Foundation',
        });
      });

      // Panel closes and success message appears
      await waitFor(() => {
        expect(screen.getByText(/metadata successfully enriched and saved to your library/i)).toBeInTheDocument();
      });

      // Updated publisher is reflected in paper view
      expect(screen.getByText(/publisher: neural information processing systems foundation/i)).toBeInTheDocument();
    });

    it('does not mutate or save paper when suggestions are merely reviewed or cancelled', async () => {
      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockReadyResponse);

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /enrich metadata/i }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument();
      });

      // Cancel without applying
      await user.click(screen.getByRole('button', { name: /cancel/i }));

      expect(screen.queryByLabelText(/metadata enrichment panel/i)).not.toBeInTheDocument();
      expect(paperApi.updatePaper).not.toHaveBeenCalled();
    });

    it('renders ambiguous candidates list and allows user to select a candidate', async () => {
      const mockAmbiguousResponse = {
        paperId: 'paper-123',
        status: 'ambiguous',
        candidates: [
          {
            id: 'https://openalex.org/W2146529362',
            openAlexId: 'W2146529362',
            doi: '10.48550/arxiv.1406.2661',
            title: 'Generative Adversarial Nets',
            authors: ['Ian Goodfellow'],
            year: 2014,
            venue: 'NeurIPS',
          },
          {
            id: 'https://openalex.org/W2963403868',
            openAlexId: 'W2963403868',
            title: 'Generative Adversarial Networks (Review)',
            authors: ['Other Author'],
            year: 2018,
            venue: 'IEEE Review',
          },
        ],
      };

      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockAmbiguousResponse);
      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockReadyResponse);

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /enrich metadata/i }));

      await waitFor(() => {
        expect(screen.getByText(/multiple matching publications found/i)).toBeInTheDocument();
      });

      expect(screen.getByText('Generative Adversarial Networks (Review)')).toBeInTheDocument();

      // Click "Select Candidate" on first candidate
      const selectBtns = screen.getAllByRole('button', { name: /select candidate/i });
      await user.click(selectBtns[0]);

      // Should request suggestions for the selected candidate's OpenAlex ID
      await waitFor(() => {
        expect(paperApi.getEnrichSuggestions).toHaveBeenCalledWith('paper-123', 'W2146529362');
      });

      await waitFor(() => {
        expect(screen.getByText(/proposed metadata changes/i)).toBeInTheDocument();
      });
    });

    it('renders not_found state when no match is found and allows retry', async () => {
      const mockNotFoundResponse = {
        paperId: 'paper-123',
        status: 'not_found',
        message: 'No matching publication found in OpenAlex for this paper.',
      };

      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockNotFoundResponse);
      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockReadyResponse);

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /enrich metadata/i }));

      await waitFor(() => {
        expect(screen.getByText('No Matching Publication Found')).toBeInTheDocument();
      });

      expect(screen.getByText('No matching publication found in OpenAlex for this paper.')).toBeInTheDocument();

      // Click Retry Search
      const retryBtn = screen.getByRole('button', { name: /retry search/i });
      await user.click(retryBtn);

      await waitFor(() => {
        expect(screen.getByText(/proposed metadata changes/i)).toBeInTheDocument();
      });
      expect(paperApi.getEnrichSuggestions).toHaveBeenCalledTimes(2);
    });

    it('displays error message when suggestions request fails and allows retry', async () => {
      paperApi.getEnrichSuggestions.mockRejectedValueOnce(
        new Error('OpenAlex rate limit exceeded. Please try again later.')
      );
      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockReadyResponse);

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /enrich metadata/i }));

      await waitFor(() => {
        expect(screen.getByText(/unable to retrieve enrichment suggestions/i)).toBeInTheDocument();
      });

      expect(screen.getByText(/openalex rate limit exceeded/i)).toBeInTheDocument();

      // Retry
      const tryAgainBtn = screen.getByRole('button', { name: /try again/i });
      await user.click(tryAgainBtn);

      await waitFor(() => {
        expect(screen.getByText(/proposed metadata changes/i)).toBeInTheDocument();
      });
    });

    it('displays error in enrichment panel when apply update fails', async () => {
      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockReadyResponse);
      paperApi.updatePaper.mockRejectedValueOnce(new Error('A paper with this DOI already exists'));

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /enrich metadata/i }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /apply 1 selected change/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /apply 1 selected change/i }));

      await waitFor(() => {
        expect(screen.getByText(/a paper with this doi already exists/i)).toBeInTheDocument();
      });
    });

    it('displays message when status is ready but suggestions list is empty', async () => {
      const mockEmptySuggestionsResponse = {
        paperId: 'paper-123',
        status: 'ready',
        matchedWork: {
          openAlexId: 'W2146529362',
          title: 'Generative Adversarial Nets',
        },
        suggestions: [],
      };

      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockEmptySuggestionsResponse);

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /enrich metadata/i }));

      await waitFor(() => {
        expect(
          screen.getByText('Your paper already contains all available metadata matching this publication.')
        ).toBeInTheDocument();
      });

      expect(
        screen.getByText('No new fields or alternative values to suggest.')
      ).toBeInTheDocument();

      const doneBtn = screen.getByRole('button', { name: /done/i });
      await user.click(doneBtn);

      expect(screen.queryByLabelText(/metadata enrichment panel/i)).not.toBeInTheDocument();
    });

    it('disables the apply button when all fields are deselected', async () => {
      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockReadyResponse);

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /enrich metadata/i }));

      await waitFor(() => {
        expect(screen.getByText(/proposed metadata changes/i)).toBeInTheDocument();
      });

      // Initially 1 field (publisher) is checked
      const publisherCheckbox = screen.getByRole('checkbox', { name: /publisher/i });
      expect(publisherCheckbox).toBeChecked();
      const applyBtn = screen.getByRole('button', { name: /apply 1 selected change/i });
      expect(applyBtn).toBeEnabled();

      // Deselect publisher -> count reaches 0
      await user.click(publisherCheckbox);
      expect(publisherCheckbox).not.toBeChecked();

      expect(screen.getByText('0 selected')).toBeInTheDocument();
      const zeroApplyBtn = screen.getByRole('button', { name: /apply 0 selected changes/i });
      expect(zeroApplyBtn).toBeDisabled();
    });

    it('displays error in enrichment panel when candidate selection fails and allows retry', async () => {
      const mockAmbiguousResponse = {
        paperId: 'paper-123',
        status: 'ambiguous',
        candidates: [
          {
            id: 'https://openalex.org/W999',
            openAlexId: 'W999',
            title: 'Candidate Work Title',
            authors: ['Author'],
            year: 2021,
          },
        ],
      };

      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockAmbiguousResponse);
      paperApi.getEnrichSuggestions.mockRejectedValueOnce(
        new Error('Failed to fetch details for candidate work.')
      );

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /enrich metadata/i }));

      await waitFor(() => {
        expect(screen.getByText('Candidate Work Title')).toBeInTheDocument();
      });

      const selectBtn = screen.getByRole('button', { name: /select candidate/i });
      await user.click(selectBtn);

      await waitFor(() => {
        expect(screen.getByText(/failed to fetch details for candidate work/i)).toBeInTheDocument();
      });

      expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    });

    it('renders long abstracts and multiple authors cleanly in review diff', async () => {
      const longAbstract = 'A'.repeat(300);
      const mockRichResponse = {
        paperId: 'paper-123',
        status: 'ready',
        matchedWork: {
          openAlexId: 'W12345',
          title: 'Paper With Rich Metadata',
        },
        suggestions: [
          {
            field: 'abstract',
            currentValue: 'Short abstract',
            suggestedValue: longAbstract,
            type: 'update',
          },
          {
            field: 'authors',
            currentValue: ['Author One'],
            suggestedValue: ['Author One', 'Author Two', 'Author Three'],
            type: 'update',
          },
        ],
      };

      paperApi.getEnrichSuggestions.mockResolvedValueOnce(mockRichResponse);

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /enrich metadata/i }));

      await waitFor(() => {
        expect(screen.getByText(/proposed metadata changes/i)).toBeInTheDocument();
      });

      expect(screen.getByText(longAbstract)).toBeInTheDocument();
      expect(screen.getByText('Author One, Author Two, Author Three')).toBeInTheDocument();
    });
  });

  describe('Semantic Embedding Status & Manual Retry', () => {
    it('shows Status Unavailable without retry action when embedding status is not returned', async () => {
      paperApi.getPaper.mockResolvedValueOnce({ paper: mockPaper });

      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      expect(screen.getByText('Status Unavailable')).toBeInTheDocument();
      expect(
        screen.getByText(/embedding status is not included in the paper details response/i)
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /retry embedding/i })).not.toBeInTheDocument();
    });

    it.each([
      ['pending', 'Pending', /queued for semantic embedding generation/i],
      ['processing', 'Processing', /currently being generated/i],
      ['completed', 'Completed', /indexed and ready for semantic search/i],
    ])(
      'displays %s state cleanly without offering a retry button',
      async (status, label, descriptionMatcher) => {
        paperApi.getPaper.mockResolvedValueOnce({
          paper: { ...mockPaper, embedding: { status } },
        });

        renderPaperDetail();

        await waitFor(() => {
          expect(screen.getByText(label)).toBeInTheDocument();
        });

        expect(screen.getByText(descriptionMatcher)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /retry embedding/i })).not.toBeInTheDocument();
      }
    );

    it.each([['failed', 'Failed'], ['outdated', 'Outdated']])(
      'allows manual retry for %s embedding state and updates displayed state on success',
      async (initialStatus, initialLabel) => {
        paperApi.getPaper.mockResolvedValueOnce({
          paper: { ...mockPaper, embedding: { status: initialStatus } },
        });
        paperApi.retryPaperEmbedding.mockResolvedValueOnce({
          embedding: {
            status: 'pending',
            action: 'retried',
            paperId: 'paper-123',
          },
        });

        const user = userEvent.setup();
        renderPaperDetail();

        await waitFor(() => {
          expect(screen.getByText(initialLabel)).toBeInTheDocument();
        });

        const retryButton = screen.getByRole('button', { name: /retry embedding/i });
        await user.click(retryButton);

        await waitFor(() => {
          expect(paperApi.retryPaperEmbedding).toHaveBeenCalledWith('paper-123');
        });

        expect(screen.getByText('Pending')).toBeInTheDocument();
        expect(screen.getByText('Embedding generation re-queued.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /retry embedding/i })).not.toBeInTheDocument();
      }
    );

    it('shows loading/disabled state during retry and prevents duplicate requests', async () => {
      let resolveRetry;
      const pendingRetry = new Promise((resolve) => {
        resolveRetry = resolve;
      });

      paperApi.getPaper.mockResolvedValueOnce({
        paper: { ...mockPaper, embedding: { status: 'failed' } },
      });
      paperApi.retryPaperEmbedding.mockReturnValueOnce(pendingRetry);

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /retry embedding/i })).toBeInTheDocument();
      });

      const retryButton = screen.getByRole('button', { name: /retry embedding/i });
      await user.click(retryButton);

      const retryingButton = screen.getByRole('button', { name: /retrying/i });
      expect(retryingButton).toBeDisabled();

      // Attempt duplicate click while request is in flight
      await user.click(retryingButton);
      expect(paperApi.retryPaperEmbedding).toHaveBeenCalledTimes(1);

      resolveRetry({
        embedding: { status: 'pending', action: 'retried', paperId: 'paper-123' },
      });

      await waitFor(() => {
        expect(screen.getByText('Pending')).toBeInTheDocument();
      });
    });

    it('displays error feedback on unauthorized/not-found retry API failure without changing status', async () => {
      paperApi.getPaper.mockResolvedValueOnce({
        paper: { ...mockPaper, embedding: { status: 'failed' } },
      });
      const apiErr = new Error('Paper not found');
      apiErr.status = 404;
      paperApi.retryPaperEmbedding.mockRejectedValueOnce(apiErr);

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /retry embedding/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /retry embedding/i }));

      await waitFor(() => {
        expect(screen.getByText('Paper not found')).toBeInTheDocument();
      });

      expect(screen.getByText('Failed')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /retry embedding/i })).toBeEnabled();
    });
  });

  describe('Research Topics Assignment', () => {
    it('displays assigned topics and allows assigning/removing topics via modal', async () => {
      const sampleTopic = {
        id: 'topic-1',
        name: 'Generative Models',
        slug: 'generative-models',
        color: '#4F46E5',
      };
      topicApi.getPaperTopics.mockResolvedValueOnce({ topics: [] });
      topicApi.getTopics.mockResolvedValueOnce({ topics: [sampleTopic] });

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByText(/no topics assigned yet/i)).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /manage topics/i }));

      await waitFor(() => {
        expect(screen.getByRole('dialog', { name: /manage topics/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /generative models/i }));

      await waitFor(() => {
        expect(topicApi.addPaperToTopic).toHaveBeenCalledWith('topic-1', 'paper-123');
      });

      await user.click(screen.getByRole('button', { name: /done/i }));
      expect(screen.getByText('Generative Models')).toBeInTheDocument();

      await user.click(screen.getByTitle('Remove topic'));
      await waitFor(() => {
        expect(topicApi.removePaperFromTopic).toHaveBeenCalledWith('topic-1', 'paper-123');
      });
    });
  });

  describe('Citations Workspace (P8-05C)', () => {
    it('renders outgoing and incoming citations with In Library, External Reference, and Manual/Provider badges', async () => {
      paperApi.getPaperCitations
        .mockResolvedValueOnce({
          citations: [
            {
              id: 'edge-out-1',
              direction: 'outgoing',
              resolution: 'internal',
              isManual: true,
              provenance: { source: 'user_manual' },
              targetPaper: {
                id: 'paper-200',
                title: 'Deep Learning',
                authors: ['Yann LeCun'],
                year: 2015,
                doi: '10.1038/nature14539',
              },
            },
            {
              id: 'edge-out-2',
              direction: 'outgoing',
              resolution: 'external',
              isManual: false,
              provenance: { source: 'openalex' },
              targetPaper: null,
              targetExternalKey: 'doi:10.1000/ext-1',
              targetDoi: '10.1000/ext-1',
              targetMetadata: { title: 'External Ref Work', authors: ['Jane Doe'], year: 2019, venue: 'ICML' },
            },
          ],
          pagination: { page: 1, limit: 10, total: 2, totalPages: 1 },
          summary: { outgoingTotal: 2, incomingTotal: 1 },
        })
        .mockResolvedValueOnce({
          citations: [
            {
              id: 'edge-in-1',
              direction: 'incoming',
              resolution: 'internal',
              isManual: false,
              provenance: { source: 'crossref' },
              sourcePaper: {
                id: 'paper-300',
                title: 'Follow-up Study',
                authors: ['Bob'],
                year: 2021,
              },
            },
          ],
          pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
          summary: { outgoingTotal: 2, incomingTotal: 1 },
        });

      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByText('Deep Learning')).toBeInTheDocument();
      });

      expect(screen.getByText('External Ref Work')).toBeInTheDocument();
      expect(screen.getByText('Follow-up Study')).toBeInTheDocument();
      expect(screen.getAllByText('In Library').length).toBe(2);
      expect(screen.getByText('External Reference')).toBeInTheDocument();
      expect(screen.getByText('Manual')).toBeInTheDocument();
      expect(screen.getByText('OpenAlex')).toBeInTheDocument();
      expect(screen.getByText('Crossref')).toBeInTheDocument();
    });

    it('supports preview extract, partial failure diagnostics, manual add, and edge removal', async () => {
      paperApi.getPaperCitations.mockResolvedValue({
        citations: [],
        pagination: { page: 1, limit: 10, total: 0, totalPages: 0 },
        summary: { outgoingTotal: 0, incomingTotal: 0 },
      });
      paperApi.extractPaperCitations
        .mockResolvedValueOnce({
          status: 'preview',
          providerUsed: 'openalex',
          totalReferencesAvailable: 120,
          processedCount: 100,
          truncated: true,
          maxReferencesLimit: 100,
          createdInternalCount: 1,
          createdExternalCount: 2,
          alreadyExistsCount: 0,
          skippedIncompleteCount: 0,
          ambiguousCount: 1,
          failedCount: 0,
        })
        .mockResolvedValueOnce({
          status: 'partial_failure',
          partialFailure: true,
          providerUsed: 'openalex',
          totalReferencesAvailable: 120,
          processedCount: 100,
          truncated: true,
          maxReferencesLimit: 100,
          createdInternalCount: 1,
          createdExternalCount: 1,
          alreadyExistsCount: 0,
          skippedIncompleteCount: 0,
          ambiguousCount: 0,
          failedCount: 1,
          failedReferences: [
            { index: 2, title: 'Failed Ref', reason: 'Database write failed', errorCode: 'DATABASE_WRITE_FAILED' },
          ],
        });

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /preview extract/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /preview extract/i }));

      await waitFor(() => {
        expect(screen.getByText(/citation extraction preview/i)).toBeInTheDocument();
      });
      expect(screen.getByText(/capped at the first 100/i)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /confirm & save citations/i }));

      await waitFor(() => {
        expect(screen.getByText(/citation extraction partially completed/i)).toBeInTheDocument();
      });
      expect(screen.getByText(/DATABASE_WRITE_FAILED/)).toBeInTheDocument();
    });

    it('renders Explore Graph action linking to the paper knowledge graph route', async () => {
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('link', { name: /explore graph/i })).toHaveAttribute(
          'href',
          '/graph/paper-123'
        );
      });
    });

    it('renders arXiv badge, accessible modals closing on Escape, and linked manual citation form', async () => {
      paperApi.getPaper.mockResolvedValueOnce({
        paper: { ...mockPaper, arxivId: '1406.2661' },
      });
      paperApi.getPaperCitations.mockResolvedValue({
        citations: [],
        pagination: { page: 1, limit: 10, total: 0, totalPages: 0 },
        summary: { outgoingTotal: 0, incomingTotal: 0 },
      });

      const user = userEvent.setup();
      renderPaperDetail();

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Generative Adversarial Nets' })).toBeInTheDocument();
      });

      expect(screen.getByText('arXiv: 1406.2661')).toBeInTheDocument();

      // Open Delete modal and verify accessible dialog + Escape close
      await user.click(screen.getByRole('button', { name: /delete paper/i }));
      expect(screen.getByRole('dialog', { name: /delete publication/i })).toBeInTheDocument();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog', { name: /delete publication/i })).not.toBeInTheDocument();

      // Open Add Outgoing Citation modal and verify linked External Reference controls
      await user.click(screen.getByRole('button', { name: /add citation/i }));
      expect(screen.getByRole('dialog', { name: /add outgoing citation/i })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /external reference/i }));
      expect(screen.getByLabelText(/doi \(optional\)/i)).toBeInTheDocument();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog', { name: /add outgoing citation/i })).not.toBeInTheDocument();
    });
  });
});
