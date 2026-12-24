import type { ChannelType, Language } from './types';

export type ChannelLifecycleStatus = 'active' | 'under_development';

export interface ChannelAvailability {
  channel: ChannelType;
  status: ChannelLifecycleStatus;
  /** True only when merchants may connect/authorize this channel now. */
  connectEnabled: boolean;
  /** True when the channel can receive and process customer messages now. */
  messagingEnabled: boolean;
}

/**
 * Central feature flags for official messaging channels.
 * Messenger is fully active. Instagram and WhatsApp stay under development:
 * existing integration code and credentials are preserved, but new merchant
 * connections are disabled and fake connected states must not be shown.
 */
export const CHANNEL_AVAILABILITY: Record<ChannelType, ChannelAvailability> = {
  messenger: {
    channel: 'messenger',
    status: 'active',
    connectEnabled: true,
    messagingEnabled: true,
  },
  instagram: {
    channel: 'instagram',
    status: 'under_development',
    connectEnabled: false,
    messagingEnabled: false,
  },
  whatsapp: {
    channel: 'whatsapp',
    status: 'under_development',
    connectEnabled: false,
    messagingEnabled: false,
  },
};

export function getChannelAvailability(channel: ChannelType): ChannelAvailability {
  return CHANNEL_AVAILABILITY[channel] || CHANNEL_AVAILABILITY.messenger;
}

export function isChannelConnectEnabled(channel: ChannelType): boolean {
  return getChannelAvailability(channel).connectEnabled;
}

export function isChannelUnderDevelopment(channel: ChannelType): boolean {
  return getChannelAvailability(channel).status === 'under_development';
}

export const UNDER_DEVELOPMENT_LABEL: Record<Language, string> = {
  ar: 'قيد التطوير',
  fr: 'En cours de développement',
  en: 'Under Development',
};

export const UNDER_DEVELOPMENT_NOTE: Record<Language, string> = {
  ar: 'هذه القناة قيد التطوير حالياً. الربط الجديد غير متاح، وبيانات التكامل المحفوظة تبقى كما هي.',
  fr: 'Ce canal est en cours de développement. La nouvelle connexion est désactivée et les identifiants existants sont conservés.',
  en: 'This channel is under development. New connections are disabled and existing integration credentials are preserved.',
};
