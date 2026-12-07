// Sharing text to WhatsApp or the phone's share sheet, with the clipboard as the last resort (desktop browsers).
import * as Clipboard from 'expo-clipboard';
import { Linking, Platform, Share } from 'react-native';
import { API_BASE } from './account';

/** The link people tap to open Streakr: this site on the web, the server's site from the phone app. */
export const appLink = () => (Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : API_BASE);

export type ShareResult = 'shared' | 'copied';

/** The share sheet; copies the text when there is none. */
export async function shareText(message: string): Promise<ShareResult> {
  try {
    await Share.share({ message });
    return 'shared';
  } catch {
    await Clipboard.setStringAsync(message);
    return 'copied';
  }
}

/** Opens WhatsApp with the text written; falls back to the share sheet. */
export async function shareOnWhatsApp(message: string): Promise<ShareResult> {
  try {
    await Linking.openURL(`https://wa.me/?text=${encodeURIComponent(message)}`);
    return 'shared';
  } catch {
    return shareText(message);
  }
}
