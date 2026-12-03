import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext.jsx';
import LoginPage from '../LoginPage.jsx';
import RegisterPage from '../RegisterPage.jsx';
import { authApi } from '../../services/authApi.js';

vi.mock('../../services/authApi.js', () => ({
  authApi: {
    getCurrentUser: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
  },
}));

function renderAuthRoute(initialEntry, element) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={initialEntry === '/login' ? element : <div>Login</div>} />
          <Route
            path="/register"
            element={initialEntry === '/register' ? element : <div>Register</div>}
          />
          <Route path="/" element={<div>Dashboard Route</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe('Authentication Pages (LoginPage & RegisterPage)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authApi.getCurrentUser.mockResolvedValue({ user: null });
  });

  describe('LoginPage', () => {
    it('validates email/password inputs, links labels cleanly, and toggles password visibility accessibly', async () => {
      const user = userEvent.setup();
      renderAuthRoute('/login', <LoginPage />);

      await waitFor(() => {
        expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /sign in/i }));

      expect(screen.getByText('Email address is required.')).toBeInTheDocument();
      expect(screen.getByText('Password is required.')).toBeInTheDocument();
      expect(screen.getByLabelText(/email address/i)).toHaveAttribute('aria-invalid', 'true');

      const passwordInput = screen.getByLabelText(/^password$/i);
      const toggleBtn = screen.getByRole('button', { name: 'Show password' });
      expect(passwordInput).toHaveAttribute('type', 'password');
      expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');

      await user.click(toggleBtn);
      expect(passwordInput).toHaveAttribute('type', 'text');
      expect(screen.getByRole('button', { name: 'Hide password' })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
    });

    it('submits valid credentials, displays server error on rejection, and navigates on success', async () => {
      const user = userEvent.setup();
      authApi.login
        .mockRejectedValueOnce(new Error('Invalid email or password'))
        .mockResolvedValueOnce({ user: { id: 'u1', email: 'scholar@uni.edu' } });

      renderAuthRoute('/login', <LoginPage />);

      const emailInput = await screen.findByLabelText(/email address/i);
      const passwordInput = screen.getByLabelText(/^password$/i);

      await user.type(emailInput, 'scholar@uni.edu');
      await user.type(passwordInput, 'secret123');
      await user.click(screen.getByRole('button', { name: /sign in/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Invalid email or password');
      });

      await user.click(screen.getByRole('button', { name: /sign in/i }));

      await waitFor(() => {
        expect(screen.getByText('Dashboard Route')).toBeInTheDocument();
      });
    });
  });

  describe('RegisterPage', () => {
    it('validates registration fields, toggles confirmation password visibility, and submits account creation', async () => {
      const user = userEvent.setup();
      authApi.register.mockResolvedValueOnce({
        user: { id: 'u2', email: 'jane@uni.edu', displayName: 'Jane Doe' },
      });

      renderAuthRoute('/register', <RegisterPage />);

      const nameInput = await screen.findByLabelText(/full name/i);
      const emailInput = screen.getByLabelText(/institutional or personal email/i);
      const passwordInput = screen.getByLabelText(/^password$/i);
      const confirmInput = screen.getByLabelText(/^confirm password$/i);

      await user.type(nameInput, 'Jane Doe');
      await user.type(emailInput, 'jane@uni.edu');
      await user.type(passwordInput, 'short');
      await user.type(confirmInput, 'mismatch');
      await user.click(screen.getByRole('button', { name: /create account/i }));

      expect(
        screen.getByText('Password must be at least 8 characters long.')
      ).toBeInTheDocument();
      expect(screen.getByText('Passwords do not match.')).toBeInTheDocument();

      const toggleConfirm = screen.getByRole('button', { name: 'Show confirmation password' });
      await user.click(toggleConfirm);
      expect(confirmInput).toHaveAttribute('type', 'text');

      await user.clear(passwordInput);
      await user.clear(confirmInput);
      await user.type(passwordInput, 'strongpass123');
      await user.type(confirmInput, 'strongpass123');
      await user.click(screen.getByRole('button', { name: /create account/i }));

      await waitFor(() => {
        expect(authApi.register).toHaveBeenCalledWith({
          displayName: 'Jane Doe',
          email: 'jane@uni.edu',
          password: 'strongpass123',
        });
        expect(screen.getByText('Dashboard Route')).toBeInTheDocument();
      });
    });
  });
});
