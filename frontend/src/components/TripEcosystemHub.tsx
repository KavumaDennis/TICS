/**
 * TripEcosystemHub.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Unified Phase 2 + Phase 4 widget for TripDetailsScreen using exact TICS
 * bluish-white cards, pill inputs, and royal-blue pill buttons.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Share, TextInput, View } from 'react-native';
import { showAppAlert } from '@/src/components/AlertModal';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { SafeText } from '@/src/components/responsive/SafeText';
import {
  createTripShareLink,
  inviteTripCompanion,
  joinTripByInvite,
} from '@/src/services/EcosystemService';

const WEB_PORTAL_BASE =
  process.env.EXPO_PUBLIC_WEB_PORTAL_URL?.replace(/\/$/, '') || 'https://tics-portal.web.app';

interface TripEcosystemHubProps {
  tripId: string;
  tripTitle: string;
  companionEmails?: string[];
  onOpenChat?: () => void;
}

export default function TripEcosystemHub({
  tripId,
  tripTitle,
  companionEmails = [],
  onOpenChat,
}: TripEcosystemHubProps) {
  const [sharing, setSharing] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [companionEmail, setCompanionEmail] = useState('');
  const [inviting, setInviting] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleGenerateLiveLink = async () => {
    setSharing(true);
    setStatusMsg(null);
    try {
      const res = await createTripShareLink({
        tripId,
        expiresInHours: 72,
        showFlight: true,
        showWeather: true,
        showPickupStatus: true,
        showHotel: false,
      });
      const fullUrl = `${WEB_PORTAL_BASE}${res.sharePath}`;
      setShareUrl(fullUrl);
      await Share.share({
        title: `Live Trip Status: ${tripTitle}`,
        message: `Track my live flight & pickup status for "${tripTitle}" on TICS:\n${fullUrl}`,
      }).catch(() => undefined);
    } catch (err: any) {
      showAppAlert('Live Link', err?.message || 'Could not create TICS Live Link.');
    } finally {
      setSharing(false);
    }
  };

  const handleInviteCompanion = async () => {
    const email = companionEmail.trim().toLowerCase();
    if (!email.includes('@')) {
      showAppAlert('Companion Invite', 'Please enter a valid email address.');
      return;
    }
    setInviting(true);
    setStatusMsg(null);
    try {
      const res = await inviteTripCompanion({ tripId, email });
      setCompanionEmail('');
      setStatusMsg(
        res.autoLinked
          ? `${email} was linked to this shared trip immediately.`
          : `Invite code ${res.inviteCode} created for ${email}.`,
      );
    } catch (err: any) {
      showAppAlert('Companion Invite', err?.message || 'Could not invite companion.');
    } finally {
      setInviting(false);
    }
  };

  const handleJoinCode = async () => {
    if (!joinCode.trim()) return;
    setJoining(true);
    try {
      await joinTripByInvite(joinCode.trim());
      setJoinCode('');
      setStatusMsg('Joined shared group trip!');
    } catch (err: any) {
      showAppAlert('Join Trip', err?.message || 'Invalid invite code.');
    } finally {
      setJoining(false);
    }
  };

  return (
    <View className="gap-3.5 rounded-4xl border border-tics-amber/15 bg-tics-amber/25 p-5">
      <View className="flex-row items-center gap-2">
        <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[10px] border-tics-amber/20 bg-tics-amber/35 self-start px-3 py-1 rounded-full text-tics-text">
          SHARING & COORDINATION
        </SafeText>
      </View>

      {statusMsg ? (
        <View className="rounded-full border border-tics-blue/35 bg-tics-blue/20 px-4 py-2.5">
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-tics-text">
            {statusMsg}
          </SafeText>
        </View>
      ) : null}

      {/* Signature TICS Bluish-White Pill Buttons */}
      <View className="flex-row gap-2.5">
        <Pressable
          disabled={sharing}
          onPress={handleGenerateLiveLink}
          className="flex-1 flex-row items-center justify-center gap-2 rounded-full border border-tics-amber/20 bg-tics-amber/35 px-4 py-5 active:opacity-80"
        >
          {sharing ? (
            <ActivityIndicator size="small" color="#F8FAFC" />
          ) : (
            <Ionicons name="share-social-outline" size={15} color="#F8FAFC" />
          )}
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-tics-text">
            Share Live Link
          </SafeText>
        </Pressable>

        {onOpenChat && (
          <Pressable
            onPress={onOpenChat}
            className="flex-1 flex-row items-center justify-center gap-2 rounded-full border border-tics-amber/50 bg-white/[0.06] px-4 py-5 active:opacity-80"
          >
            <Ionicons name="chatbubble-ellipses-outline" size={15} color="#93C5FD" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-tics-text">
              Operator Chat
            </SafeText>
          </Pressable>
        )}
      </View>

      {shareUrl && (
        <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[10px] text-tics-muted">
          Active Live Link (72h): {shareUrl}
        </SafeText>
      )}

      {/* Shared Group Trips */}
      <View className="gap-2.5 border-t border-white/10 pt-3">
        <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="ml-1 text-[10px] text-tics-muted">
          SHARED GROUP TRIP · INVITE CO-TRAVELERS ({companionEmails.length})
        </SafeText>
        <View className="flex-row gap-2">
          <TextInput
            value={companionEmail}
            onChangeText={setCompanionEmail}
            placeholder="companion@email.com"
            placeholderTextColor="rgba(248,250,252,0.4)"
            autoCapitalize="none"
            keyboardType="email-address"
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="flex-1 rounded-full border border-tics-amber/30 bg-white/[0.05] px-4 py-4 text-[12px] text-tics-text"
          />
          <Pressable
            disabled={inviting || !companionEmail.trim()}
            onPress={handleInviteCompanion}
            className="items-center justify-center rounded-full border border-tics-amber/20 bg-tics-amber/35 px-5 active:opacity-80"
            style={{ opacity: !companionEmail.trim() || inviting ? 0.5 : 1 }}
          >
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-tics-text">
              {inviting ? '…' : 'Invite'}
            </SafeText>
          </Pressable>
        </View>

        <View className="flex-row gap-2">
          <TextInput
            value={joinCode}
            onChangeText={setJoinCode}
            placeholder="Have an invite code? Enter here"
            placeholderTextColor="rgba(248,250,252,0.4)"
            autoCapitalize="characters"
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="flex-1 rounded-full border border-tics-amber/30 bg-white/[0.05] px-4 py-4 text-[11px] text-tics-text"
          />
          <Pressable
            disabled={joining || !joinCode.trim()}
            onPress={handleJoinCode}
            className="items-center justify-center rounded-full border border-tics-amber/50 bg-white/[0.06] px-5 active:opacity-80"
            style={{ opacity: !joinCode.trim() || joining ? 0.5 : 1 }}
          >
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-tics-text">
              {joining ? '…' : 'Join'}
            </SafeText>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
