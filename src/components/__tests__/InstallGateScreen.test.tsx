import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { InstallGateScreen } from '../InstallGateScreen';

const mockUsePwa = vi.fn();
const mockIsAndroid = vi.fn();

vi.mock('../../utils/pwa', () => ({
  usePwa: () => mockUsePwa(),
  isAndroidUserAgent: () => mockIsAndroid(),
}));

describe('InstallGateScreen', () => {
  beforeEach(() => {
    mockUsePwa.mockReset();
    mockIsAndroid.mockReturnValue(false);
  });

  it('always shows direct install button on Android browser', () => {
    mockIsAndroid.mockReturnValue(true);
    mockUsePwa.mockReturnValue({
      canInstallAndroid: false,
      isApple: false,
      isIosSafari: false,
      isInAppBrowser: false,
      promptInstall: vi.fn(),
    });

    render(<InstallGateScreen />);

    const btn = screen.getByRole('button', { name: /uygulamayı yükle/i });
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.getByText(/üç nokta/i)).toBeInTheDocument();
  });

  it('shows Safari copy-link warning in non-Safari iOS browser', () => {
    mockUsePwa.mockReturnValue({
      canInstallAndroid: false,
      isApple: true,
      isIosSafari: false,
      isInAppBrowser: false,
      promptInstall: vi.fn(),
    });

    render(<InstallGateScreen />);

    expect(screen.getByRole('button', { name: /bağlantıyı kopyala/i })).toBeInTheDocument();
    expect(screen.getByText(/ana ekrana ekle/i)).toBeInTheDocument();
  });

  it('shows Chrome copy-link warning in Android in-app browser', () => {
    mockIsAndroid.mockReturnValue(true);
    mockUsePwa.mockReturnValue({
      canInstallAndroid: false,
      isApple: false,
      isIosSafari: false,
      isInAppBrowser: true,
      promptInstall: vi.fn(),
    });

    render(<InstallGateScreen />);

    expect(screen.getByRole('button', { name: /bağlantıyı kopyala/i })).toBeInTheDocument();
    expect(screen.getByText(/chrome/i)).toBeInTheDocument();
  });

  it('shows desktop browser instruction when prompt is unavailable', () => {
    mockUsePwa.mockReturnValue({
      canInstallAndroid: false,
      isApple: false,
      isIosSafari: false,
      isInAppBrowser: false,
      promptInstall: vi.fn(),
    });

    render(<InstallGateScreen />);

    expect(screen.getByText(/adres çubuğunun sağındaki/i)).toBeInTheDocument();
  });
});
