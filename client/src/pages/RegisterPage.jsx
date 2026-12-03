import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { Eye, EyeOff, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, FormField, Input, StatusBanner } from '../components/ui/index.js';

/**
 * Editorial academic registration page.
 * Registers new researcher accounts and navigates to the workspace dashboard.
 */
export default function RegisterPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { register, clearError } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Clear any existing auth errors when the registration page mounts
  useEffect(() => {
    clearError();
  }, [clearError]);

  const validateForm = () => {
    const errors = {};
    const trimmedName = displayName.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      errors.displayName = 'Display name is required.';
    }

    if (!trimmedEmail) {
      errors.email = 'Email address is required.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errors.email = 'Please enter a valid email address.';
    }

    if (!password) {
      errors.password = 'Password is required.';
    } else if (password.length < 8) {
      errors.password = 'Password must be at least 8 characters long.';
    }

    if (!confirmPassword) {
      errors.confirmPassword = 'Confirmation password is required.';
    } else if (confirmPassword !== password) {
      errors.confirmPassword = 'Passwords do not match.';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setServerError('');
    clearError();

    if (!validateForm()) {
      return;
    }

    setIsSubmitting(true);
    try {
      await register({
        displayName: displayName.trim(),
        email: email.trim(),
        password,
      });

      navigate('/', { replace: true });
    } catch (err) {
      setServerError(err.message || 'Registration failed. Please review your details.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--rf-bg-canvas)] text-[var(--rf-ink-primary)] flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        {/* Brand Masthead */}
        <div className="flex flex-col items-center text-center">
          <div className="h-10 w-10 rounded-[var(--rf-radius-card)] bg-[var(--rf-ink-primary)] text-[var(--rf-bg-surface)] flex items-center justify-center font-serif text-xl font-semibold shadow-[var(--rf-shadow-card)] mb-4">
            RF
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--rf-ink-primary)]">
            Create researcher account
          </h1>
          <p className="text-sm text-[var(--rf-text-secondary)] mt-2 max-w-xs leading-relaxed">
            Begin organizing literature, managing citations, and exploring scholarly knowledge.
          </p>
        </div>

        {/* Form Sheet */}
        <div className="mt-8 bg-[var(--rf-bg-surface)] py-8 px-6 sm:px-8 rounded-[var(--rf-radius-card)] border border-[var(--rf-border)] shadow-[var(--rf-shadow-card)] space-y-6">
          {serverError && <StatusBanner variant="error" message={serverError} />}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <FormField
              id="displayName"
              label="Full name / display name"
              error={fieldErrors.displayName}
            >
              <Input
                name="displayName"
                type="text"
                autoComplete="name"
                disabled={isSubmitting}
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  if (fieldErrors.displayName) {
                    setFieldErrors((prev) => ({ ...prev, displayName: null }));
                  }
                  if (serverError) setServerError('');
                  clearError();
                }}
                placeholder="Dr. Jane Doe"
              />
            </FormField>

            <FormField
              id="email"
              label="Institutional or personal email"
              error={fieldErrors.email}
            >
              <Input
                name="email"
                type="email"
                autoComplete="email"
                disabled={isSubmitting}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (fieldErrors.email) {
                    setFieldErrors((prev) => ({ ...prev, email: null }));
                  }
                  if (serverError) setServerError('');
                  clearError();
                }}
                placeholder="jane.doe@university.edu"
              />
            </FormField>

            <FormField
              id="password"
              label="Password"
              hint="Minimum 8 characters."
              error={fieldErrors.password}
            >
              <Input
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                disabled={isSubmitting}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (fieldErrors.password) {
                    setFieldErrors((prev) => ({ ...prev, password: null }));
                  }
                  if (serverError) setServerError('');
                  clearError();
                }}
                placeholder="••••••••"
                endAdornment={
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    className="absolute inset-y-0 right-0 px-2.5 flex items-center text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)] rounded-r-[var(--rf-radius-control)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--rf-accent)]"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                }
              />
            </FormField>

            <FormField
              id="confirmPassword"
              label="Confirm password"
              error={fieldErrors.confirmPassword}
            >
              <Input
                name="confirmPassword"
                type={showConfirmPassword ? 'text' : 'password'}
                autoComplete="new-password"
                disabled={isSubmitting}
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (fieldErrors.confirmPassword) {
                    setFieldErrors((prev) => ({ ...prev, confirmPassword: null }));
                  }
                  if (serverError) setServerError('');
                  clearError();
                }}
                placeholder="••••••••"
                endAdornment={
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={
                      showConfirmPassword
                        ? 'Hide confirmation password'
                        : 'Show confirmation password'
                    }
                    aria-pressed={showConfirmPassword}
                    className="absolute inset-y-0 right-0 px-2.5 flex items-center text-[var(--rf-text-muted)] hover:text-[var(--rf-ink-primary)] rounded-r-[var(--rf-radius-control)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--rf-accent)]"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                }
              />
            </FormField>

            <div className="pt-2">
              <Button
                type="submit"
                size="lg"
                loading={isSubmitting}
                className="w-full text-xs"
              >
                {isSubmitting ? (
                  <span>Creating account...</span>
                ) : (
                  <>
                    <span>Create Account</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </>
                )}
              </Button>
            </div>
          </form>

          <div className="pt-4 border-t border-[var(--rf-border)] text-center text-xs text-[var(--rf-text-secondary)]">
            Already have an account?{' '}
            <Link
              to="/login"
              state={location.state}
              className="font-medium text-[var(--rf-accent)] hover:text-[var(--rf-accent-deep)] underline underline-offset-2 transition-colors rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              Sign in
            </Link>
          </div>
        </div>

        <p className="mt-6 text-center text-xs text-[var(--rf-text-muted)]">
          ResearchForge Scholarly Discovery Platform
        </p>
      </div>
    </div>
  );
}
