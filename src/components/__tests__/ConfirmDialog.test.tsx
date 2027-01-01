import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { ConfirmDialog } from '../ConfirmDialog';
import { useAppStore } from '../../store/useAppStore';

describe('ConfirmDialog', () => {
  beforeEach(() => {
    useAppStore.getState().resolveConfirm(false);
  });

  it('renders nothing when no confirm request is active', () => {
    render(<ConfirmDialog />);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('renders dialog details and resolves true on confirm click', async () => {
    render(<ConfirmDialog />);
    let result: boolean | undefined;

    await act(async () => {
      void useAppStore
        .getState()
        .requestConfirm({
          title: 'İzin Bloğunu Kaldır',
          subtitle: '16 – 18 Mart 2026',
          message: 'Bu işlem seçili izinleri silecektir.',
          confirmLabel: 'Evet, Kaldır',
          cancelLabel: 'Vazgeç',
          variant: 'danger',
        })
        .then((res) => {
          result = res;
        });
    });

    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText('İzin Bloğunu Kaldır')).toBeInTheDocument();
    expect(screen.getByText('16 – 18 Mart 2026')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Evet, Kaldır' }));
    });

    expect(result).toBe(true);
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
  });

  it('resolves false on Escape key', async () => {
    render(<ConfirmDialog />);
    let result: boolean | undefined;

    await act(async () => {
      void useAppStore
        .getState()
        .requestConfirm({
          title: 'Oturumu Kapat',
          message: 'Çıkış yapmak istiyor musunuz?',
        })
        .then((res) => {
          result = res;
        });
    });

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });

    expect(result).toBe(false);
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
  });
});
