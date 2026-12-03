import React, { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { BookOpen } from 'lucide-react';
import {
  Button,
  Input,
  FormField,
  Badge,
  Modal,
  EmptyState,
  LoadingState,
  StatusBanner,
  PageHeader,
} from '../index.js';

describe('Shared UI Primitives', () => {
  describe('Button', () => {
    it('defaults to type="button" and handles click events', async () => {
      const user = userEvent.setup();
      const handleClick = vi.fn();
      render(<Button onClick={handleClick}>Save record</Button>);

      const btn = screen.getByRole('button', { name: 'Save record' });
      expect(btn).toHaveAttribute('type', 'button');

      await user.click(btn);
      expect(handleClick).toHaveBeenCalledTimes(1);
    });

    it('disables button and exposes aria-busy during loading', async () => {
      const user = userEvent.setup();
      const handleClick = vi.fn();
      render(
        <Button loading onClick={handleClick}>
          Saving...
        </Button>
      );

      const btn = screen.getByRole('button', { name: 'Saving...' });
      expect(btn).toBeDisabled();
      expect(btn).toHaveAttribute('aria-busy', 'true');

      await user.click(btn);
      expect(handleClick).not.toHaveBeenCalled();
    });
  });

  describe('Input & FormField', () => {
    it('associates label, hint, and error alert cleanly with Input via generated id', () => {
      const { rerender } = render(
        <FormField label="Digital Object Identifier" required hint="Enter a valid Crossref or DataCite DOI">
          <Input placeholder="10.48550/arXiv.1706.03762" mono />
        </FormField>
      );

      const input = screen.getByLabelText(/Digital Object Identifier/i);
      expect(input).toHaveClass('font-mono');
      const hint = screen.getByText('Enter a valid Crossref or DataCite DOI');
      expect(input).toHaveAttribute('aria-describedby', hint.id);
      expect(input).not.toHaveAttribute('aria-invalid');

      rerender(
        <FormField
          label="Digital Object Identifier"
          required
          error="Please provide a valid DOI"
        >
          <Input placeholder="10.48550/arXiv.1706.03762" />
        </FormField>
      );

      const errorInput = screen.getByLabelText(/Digital Object Identifier/i);
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Please provide a valid DOI');
      expect(errorInput).toHaveAttribute('aria-invalid', 'true');
      expect(errorInput).toHaveAttribute('aria-describedby', alert.id);
    });

    it('supports textarea rendering via as="textarea"', () => {
      render(
        <FormField label="Abstract" id="paper-abstract">
          <Input as="textarea" rows={3} />
        </FormField>
      );

      const textarea = screen.getByLabelText('Abstract');
      expect(textarea.tagName).toBe('TEXTAREA');
      expect(textarea).toHaveAttribute('id', 'paper-abstract');
    });
  });

  describe('Badge', () => {
    it('renders accessible semantic variants and optional mono styling', () => {
      render(
        <Badge variant="amber" mono pill>
          arXiv: 1706.03762
        </Badge>
      );
      const badge = screen.getByText('arXiv: 1706.03762');
      expect(badge).toHaveClass('font-mono', 'rounded-full');
    });
  });

  describe('Modal', () => {
    function ModalHarness({ disableClose = false }) {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <Button onClick={() => setOpen(true)}>Open Dialog</Button>
          <Modal
            open={open}
            onClose={() => setOpen(false)}
            title="Delete Publication"
            description="This action permanently deletes the record."
            disableClose={disableClose}
            footer={
              <>
                <Button variant="secondary" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button variant="danger">Confirm Delete</Button>
              </>
            }
          >
            <p>Modal body content</p>
          </Modal>
        </div>
      );
    }

    it('renders dialog semantics, moves focus into dialog, closes on Escape, and restores focus', async () => {
      const user = userEvent.setup();
      render(<ModalHarness />);

      const trigger = screen.getByRole('button', { name: 'Open Dialog' });
      trigger.focus();
      await user.click(trigger);

      const dialog = screen.getByRole('dialog', { name: 'Delete Publication' });
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(dialog).toHaveAttribute('aria-describedby');
      expect(dialog.contains(document.activeElement)).toBe(true);

      // Escape key closes modal and restores focus to trigger
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
    });

    it('wraps Tab and Shift+Tab focus within dialog and closes on backdrop click when permitted', async () => {
      const user = userEvent.setup();
      render(<ModalHarness />);

      const trigger = screen.getByRole('button', { name: 'Open Dialog' });
      trigger.focus();
      await user.click(trigger);

      const dialog = screen.getByRole('dialog');
      const closeBtn = screen.getByRole('button', { name: 'Close dialog' });
      const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
      const confirmBtn = screen.getByRole('button', { name: 'Confirm Delete' });

      // Shift+Tab from first enabled focusable moves to last enabled focusable inside modal
      closeBtn.focus();
      await user.keyboard('{Shift>}{Tab}{/Shift}');
      expect(document.activeElement).toBe(confirmBtn);

      // Tab from last enabled focusable wraps back to first focusable inside modal
      await user.keyboard('{Tab}');
      expect(document.activeElement).toBe(closeBtn);

      // Cancel is reachable inside loop
      await user.keyboard('{Tab}');
      expect(document.activeElement).toBe(cancelBtn);

      // Backdrop click closes when disableClose is false and restores trigger focus
      fireEvent.mouseDown(dialog.parentElement);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
    });

    it('keeps focus inside modal when disableClose toggles while open and blocks closing until re-enabled', async () => {
      const user = userEvent.setup();

      function DynamicDisableHarness() {
        const [open, setOpen] = useState(false);
        const [submitting, setSubmitting] = useState(false);
        return (
          <div>
            <Button onClick={() => setOpen(true)}>Launch Modal</Button>
            <Modal
              open={open}
              onClose={() => setOpen(false)}
              title="Submit Form"
              disableClose={submitting}
            >
              <Input aria-label="Collection Name" defaultValue="Test" />
              <Button onClick={() => setSubmitting((s) => !s)}>
                {submitting ? 'Unlock' : 'Lock'}
              </Button>
            </Modal>
          </div>
        );
      }

      render(<DynamicDisableHarness />);

      const trigger = screen.getByRole('button', { name: 'Launch Modal' });
      trigger.focus();
      await user.click(trigger);

      const lockBtn = screen.getByRole('button', { name: 'Lock' });
      lockBtn.focus();
      await user.click(lockBtn);

      // Focus stays inside modal (still on Lock/Unlock button) and body overflow remains locked
      const unlockBtn = screen.getByRole('button', { name: 'Unlock' });
      expect(document.activeElement).toBe(unlockBtn);
      expect(document.body.style.overflow).toBe('hidden');

      // While locked, Escape & backdrop click do not close
      await user.keyboard('{Escape}');
      const dialog = screen.getByRole('dialog', { name: 'Submit Form' });
      fireEvent.mouseDown(dialog.parentElement);
      expect(screen.getByRole('dialog', { name: 'Submit Form' })).toBeInTheDocument();

      // Re-enable close while open; focus still remains inside modal
      await user.click(unlockBtn);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Lock' }));

      // Escape now closes and restores focus to original trigger
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
    });
  });

  describe('EmptyState, LoadingState, StatusBanner, and PageHeader', () => {
    it('renders EmptyState with icon, copy, and action', () => {
      render(
        <EmptyState
          icon={BookOpen}
          title="No publications yet"
          description="Import your first paper by DOI."
          action={<Button>Import Paper</Button>}
        />
      );

      expect(screen.getByRole('heading', { name: 'No publications yet' })).toBeInTheDocument();
      expect(screen.getByText('Import your first paper by DOI.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Import Paper' })).toBeInTheDocument();
    });

    it('renders LoadingState with accessible status role in standard and compact modes', () => {
      const { rerender } = render(
        <LoadingState label="Loading publications..." detail="Preparing bibliographic index" />
      );
      expect(screen.getByRole('status')).toHaveTextContent('Loading publications...');
      expect(screen.getByText('Preparing bibliographic index')).toBeInTheDocument();

      rerender(<LoadingState compact label="Resolving DOI..." />);
      expect(screen.getByRole('status')).toHaveTextContent('Resolving DOI...');
    });

    it('renders StatusBanner with alert role for errors and supports dismiss callback', async () => {
      const user = userEvent.setup();
      const onDismiss = vi.fn();
      render(
        <StatusBanner
          variant="error"
          title="Lookup Failed"
          message="DOI not found."
          onDismiss={onDismiss}
        />
      );

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Lookup Failed');
      expect(alert).toHaveTextContent('DOI not found.');

      await user.click(screen.getByRole('button', { name: 'Dismiss notification' }));
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it('renders PageHeader with title, description, back link, and actions', () => {
      render(
        <MemoryRouter>
          <PageHeader
            title="Research Collections"
            description="Organize saved literature into thematic dossiers."
            backLink={{ to: '/library', label: 'Back to Library' }}
            actions={<Button>New Collection</Button>}
          />
        </MemoryRouter>
      );

      expect(screen.getByRole('heading', { level: 1, name: 'Research Collections' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Back to Library' })).toHaveAttribute('href', '/library');
      expect(screen.getByRole('button', { name: 'New Collection' })).toBeInTheDocument();
    });
  });
});
