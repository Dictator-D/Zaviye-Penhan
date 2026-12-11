import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { syncedVideosWatched } from './logic/purchaseLedger';
import { AnimatePresence, motion } from 'motion/react';
import { VALID_GIFT_REFERRAL_CODES, type DetectiveGearItem } from './data/cases';
import {
  HEART_RECOVERY_COIN_COST,
  MAX_DAILY_VIDEOS,
  MAX_HEARTS,
  calculateCaseRewards,
  createInitialCaseProgress,
  createInitialPlayerState,
  evaluateGearPurchase,
  getAssignedDifficultyTier,
  getDailyChestReward,
  getInstantSolveCost,
  getNextMidnightTimestamp,
  getNextUnlockedCaseId,
  loadPlayerState,
  reconcileDailyChestState,
  savePlayerState,
  toPersianDigits,
  validateReferralCode,
} from './logic/gameRules';
import { applyHintPurchase } from './logic/caseHints';
import {
  LUCKY_WHEEL_COOLDOWN_MS,
  LUCKY_WHEEL_INSTANT_SPIN_COST,
  isLuckyWheelReady,
  type WheelSlice,
} from './logic/luckyWheel';
import {
  buildSegmentSnapshot,
  checkRemoteContentUpdate,
  getAllAvailableCases,
  loadDownloadedContent,
  persistAndPublishSegmentSnapshot,
  saveDownloadedContent,
  shouldShowUpdateAnnouncement,
  toggleSimulatedSeasonTwoUpdate,
} from './logic/contentUpdateEngine';
import {
  AD_FAILURE_TOAST_FA,
  getAdBridgeStatusLabelFa,
  requestRewardedAd,
  triggerPostCaseInterstitialIfEligible,
  type AdPlacementKey,
} from './services/adManager';
import {
  getAttachedNativeMyketBridge,
  getMyketBillingStatusLabelFa,
  MYKET_RECEIPT_DEFERRED_TOAST_FA,
  MYKET_RECEIPT_INVALID_TOAST_FA,
  getMyketCoinBundleByKey,
  initiateMyketBundlePurchase,
  type MyketProductKey,
} from './services/myketBilling';
import {
  claimServerCoinGrants,
  completeSignIn,
  handleAuthDeepLink,
  loadAccountSession,
  logoutCloudAccount,
  redeemReferralOnServer,
  mergeCloudSnapshotIntoPlayerState,
  syncCloudProgress,
  type AccountAuthResult,
  type CloudAccountSession,
} from './services/cloudAccount';
import {
  adQuotaAllows,
  cachedRewardConfig,
  claimTelegramReward,
  clearSpendQueue,
  fetchRewardConfig,
  fetchTelegramRewarded,
  confirmPurchaseReceipt,
  flushPurchaseReceipts,
  adoptNativeReceipts,
  pendingPurchaseSkus,
  setLivePurchaseActive,
  setPurchaseCreditHandler,
  adRemainingToday,
  skipCaseOnServer,
  recordCoinSpend,
  redeemGiftCode,
  reportAdReward,
  startTelegramLink,
  claimDailyChestOnServer,
  spinWheelOnServer,
  type RewardConfig,
} from './services/rewardsApi';
import { SERVER_CHEST_ALREADY_CLAIMED_FA, SERVER_WHEEL_REFUSAL_FA } from './logic/serverRewards';
import {
  AD_DAILY_LIMIT_TOAST_FA,
  adRewardGrantDecision,
  randomId,
  adoptServerClamp,
  classifyRedeemCode,
  isSafeTelegramUrl,
} from './logic/rewards';
import { RewardsCard } from './components/RewardsCard';
import { openStorePage } from './native/androidBridges';
import type {
  AiMode,
  AudioSettings,
  DownloadedContentStore,
  MainTab,
  PlayerState,
  VerdictType,
} from './types/game';
import { soundEngine } from './audio/soundEngine';
import {
  READING_DUCK_LEVEL,
  loadDeviceSettings,
  saveDeviceSettings,
  type DeviceSettings,
} from './logic/settings';
import { getNativeAppVersion, setNativeNotificationsEnabled } from './native/androidBridges';
import { SettingsTab } from './components/SettingsTab';
import { MotionPreferenceProvider } from './components/MotionPreference';
import { ForceUpdateModal } from './components/ForceUpdateModal';
import { useAppVersionGate } from './components/useAppVersionGate';
import { IntroScreen } from './components/IntroScreen';
import { TopHud } from './components/TactileUI';
import { CoinFlyOverlay, type CoinBurstEvent } from './components/CoinFlyOverlay';
import { BottomNav } from './components/BottomNav';
import { HomeTab } from './components/HomeTab';
import { StagesTab } from './components/StagesTab';
import { ShopTab } from './components/ShopTab';
import {
  ActiveCaseScreen,
  type CaseSolveSummary,
  type RecordQuestionMeta,
} from './components/ActiveCaseScreen';
import { appendQuestionTurn, makeFeedId } from './logic/chatFeed';
import {
  markInboxRead,
  unreadCount,
  useInboxState,
  useInboxSync,
  type InboxNotification,
} from './services/notificationInbox';
import { InboxBell, InboxPanel, InboxPreview } from './components/NotificationInbox';
import { LuckyWheelModal, type WheelSpinMode, type WheelSpinStartResult } from './components/LuckyWheelModal';
import { AccountModal } from './components/AccountModal';
import { SaveRewardHintBanner } from './components/SaveRewardHintBanner';
import { getSupabase, setClientContext } from './services/supabaseClient';
import { notePlayActivity, notePlaySolved } from './services/playSession';
import { getNativeVersionCode } from './native/androidBridges';
import { ProfileEditModal } from './components/ProfileEditModal';
import { SocialModal } from './components/SocialModal';
import { clearCachedSocial, fetchSocialState, readCachedSocial } from './services/socialApi';
import {
  SKIP_ADS_REQUIRED,
  SKIP_AD_PLACEMENT,
  SKIP_FA,
  addWatched,
  clearCase,
  markServerCounted,
  parseSkipBook,
  skipDecision,
  watchedFor,
  type SkipBook,
} from './logic/caseSkip';
import type { SkipCaseResult } from './components/ActiveCaseScreen';

const SKIP_BOOK_KEY = 'zavieh_penhan_skip_ads_v1';
function safeLocalGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
import { getProfile, pullProfile, setNameChargeHandler, syncProfile } from './services/profileStore';
import { OnboardingModal } from './components/OnboardingModal';
import { clearCachedClubs } from './services/clubsApi';
import { StoryModal } from './components/StoryModal';
import { ChallengesModal } from './components/ChallengesModal';
import { HorrorIntro, shouldPlayHorrorIntro } from './components/HorrorIntro';
import { EntryCurtain } from './components/EntryCurtain';
import { flushPendingFinish, readChallengeSummary } from './services/challengesApi';
import { setStoryOwner, useStory } from './services/storyStore';
import { storySummary } from './logic/story';
import {
  ONBOARDING_KEY,
  initialOnboardingStep,
  parseOnboardingStored,
  stepAfterSignIn,
  type OnboardingStep,
} from './logic/onboarding';
import { getDeviceId } from './services/cloudAccount';
import { reportIntegrity } from './services/integrity';

// anti-tamper context (versionCode + install id) for every Supabase call; best effort, before first sync
let playCtx: { device: string; build: number } = { device: '', build: 0 };
Promise.all([getNativeVersionCode(), getDeviceId()])
  .then(([build, device]) => {
    playCtx = { device, build };
    setClientContext(build || null, device || null);
    void reportIntegrity();
  })
  .catch(() => {});
import {
  CelebrationModal,
  type CelebrationModalConfig,
} from './components/CelebrationModal';
import {
  UpdateAnnouncementModal,
  type UpdateAnnouncementConfig,
} from './components/UpdateAnnouncementModal';
import {
  DailyStreakModal,
  ProfileSettingsModal,
  RewardVideoOverlay,
  TutorialModal,
  type RewardVideoConfig,
} from './components/Overlays';

// Matches visual RTL dock order, right to left: stages=0, home=1, shop=2, settings=3
const TAB_ORDER: Record<MainTab, number> = {
  stages: 0,
  home: 1,
  shop: 2,
  settings: 3,
};

export default function App() {
  const initialStateRef = useRef<PlayerState | null>(null);
  if (!initialStateRef.current) {
    initialStateRef.current = loadPlayerState();
  }
  const previousLastActiveAtRef = useRef<number>(initialStateRef.current.lastActiveAt);

  const [state, setState] = useState<PlayerState>(() => initialStateRef.current!);
  const [downloadedContent, setDownloadedContent] = useState<DownloadedContentStore>(() =>
    loadDownloadedContent()
  );
  const [showIntro, setShowIntro] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') !== '1';
  });
  const [activeTab, setActiveTab] = useState<MainTab>('home');
  const prevTabRef = useRef<MainTab>('home');
  const [tabDirection, setTabDirection] = useState<number>(1);
  const [selectedSeason, setSelectedSeason] = useState<'s1' | 's2'>('s1');
  const [openCaseId, setOpenCaseId] = useState<number | null>(null);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  // 1.3.3: friends + co-op rooms sheet, and the player's numeric id shown on the profile card
  const [socialOpen, setSocialOpen] = useState(false);
  const [socialTab, setSocialTab] = useState<'friends' | 'room'>('friends');
  const [storyOpen, setStoryOpen] = useState(false);
  const [challengesOpen, setChallengesOpen] = useState(false);
  // 1.3.3 part 3 (D): horror intro cut (once per launch) + case entry curtain (buttons protected while it plays)
  const [horrorIntro, setHorrorIntro] = useState(false);
  const [caseCurtainDoneFor, setCaseCurtainDoneFor] = useState<number | null>(null);
  const [challengeSummary, setChallengeSummary] = useState(() => readChallengeSummary());
  useEffect(() => {
    // a guest never sees (or edits) a signed-out account's story copy
    if (!loadAccountSession()) setStoryOwner(null);
  }, []);
  const story = useStory();
  const storyStats = storySummary(story);
  const [playerNo, setPlayerNo] = useState<number | null>(() => readCachedSocial().meNo);
  const [profileEditOpen, setProfileEditOpen] = useState(false);
  // 1.3.3: first-launch onboarding (Gmail or guest → compact name + avatar box)
  // signed in at launch: decided only after the account's profile was pulled (it may already have a name)
  const onboardingAfterPullRef = useRef(false);
  const [onboardingStep, setOnboardingStepState] = useState<OnboardingStep | null>(() => {
    const signedIn = Boolean(loadAccountSession());
    const step = initialOnboardingStep(parseOnboardingStored(safeLocalGet(ONBOARDING_KEY)), {
      hasName: Boolean(getProfile().name),
      signedIn,
    });
    if (signedIn && step) {
      onboardingAfterPullRef.current = true;
      return null;
    }
    return step;
  });
  const setOnboardingStep = useCallback((step: OnboardingStep | null) => {
    setOnboardingStepState(step);
    try {
      window.localStorage.setItem(ONBOARDING_KEY, step ?? 'done');
    } catch {
      // storage full: shown again next launch at worst
    }
  }, []);
  const [deviceSettings, setDeviceSettings] = useState<DeviceSettings>(() => loadDeviceSettings());
  const [appVersion, setAppVersion] = useState<string>(() =>
    typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : ''
  );
  const updateGate = useAppVersionGate();
  const [dailyStreakModalOpen, setDailyStreakModalOpen] = useState(false);
  const [luckyWheelOpen, setLuckyWheelOpen] = useState(false);
  const [videoSpinTriggerKey, setVideoSpinTriggerKey] = useState(0);
  const [videoOverlay, setVideoOverlay] = useState<RewardVideoConfig | null>(null);
  const [celebration, setCelebration] = useState<CelebrationModalConfig | null>(null);
  const [updateModal, setUpdateModal] = useState<UpdateAnnouncementConfig | null>(null);
  const [adLoadingPlacement, setAdLoadingPlacement] = useState<AdPlacementKey | null>(null);
  const [simulateAdFailure, setSimulateAdFailure] = useState(false);
  const [purchasingBundleKey, setPurchasingBundleKey] = useState<MyketProductKey | null>(null);
  const [purchaseVerifying, setPurchaseVerifying] = useState(false);
  // 1.3.3: packs with a paid purchase still waiting for the server («در حال بررسی»)
  const [pendingSkus, setPendingSkus] = useState<string[]>(() => pendingPurchaseSkus());
  const purchaseBusyRef = useRef(false);
  const rewardedAdBusyRef = useRef(false);
  const [simulateMyketPurchase, setSimulateMyketPurchase] = useState(false);
  const [accountSession, setAccountSession] = useState<CloudAccountSession | null>(() =>
    loadAccountSession()
  );
  const [accountModalMode, setAccountModalMode] = useState<'register' | 'login' | null>(null);
  const [rewardConfig, setRewardConfig] = useState<RewardConfig>(() => cachedRewardConfig());
  const [telegramClaimed, setTelegramClaimed] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    action?: { label: string; onClick: () => void };
  } | null>(null);
  const [fullscreenAttempted, setFullscreenAttempted] = useState(false);
  const [coinBursts, setCoinBursts] = useState<CoinBurstEvent[]>([]);
  const [coinImpactKey, setCoinImpactKey] = useState(0);
  const mainFrameRef = useRef<HTMLElement | null>(null);
  const burstSeqRef = useRef(1);

  const allCases = useMemo(() => getAllAvailableCases(downloadedContent), [downloadedContent]);

  const segmentSnapshot = useMemo(
    () =>
      buildSegmentSnapshot(
        allCases,
        state,
        downloadedContent.version,
        Date.now(),
        previousLastActiveAtRef.current
      ),
    [allCases, state, downloadedContent.version]
  );

  const showToastMessage = useCallback(
    (msg: string, action?: { label: string; onClick: () => void }) => {
      setToast({ message: msg, action });
    },
    []
  );

  const triggerCoinFly = useCallback(
    (originXRatio = 0.5, originYRatio = 0.52, count = 7) => {
      const id = burstSeqRef.current++;
      setCoinBursts((prev) => [...prev, { id, originXRatio, originYRatio, count }]);
    },
    []
  );

  const handleBurstImpact = useCallback(() => {
    setCoinImpactKey((k) => k + 1);
  }, []);

  const handleBurstDone = useCallback((id: number) => {
    setCoinBursts((prev) => prev.filter((b) => b.id !== id));
  }, []);

  const handleSelectTab = useCallback((nextTab: MainTab) => {
    const prevIdx = TAB_ORDER[prevTabRef.current];
    const nextIdx = TAB_ORDER[nextTab];
    setTabDirection(nextIdx >= prevIdx ? 1 : -1);
    prevTabRef.current = nextTab;
    setActiveTab(nextTab);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const duration = toast.action ? 5200 : 3400;
    const t = window.setTimeout(() => setToast(null), duration);
    return () => clearTimeout(t);
  }, [toast]);

  // Persist player progress
  useEffect(() => {
    savePlayerState(state);
  }, [state]);

  // Supabase sign-in: OAuth deep link (Android) + auth state changes.
  const signInHandledFor = useRef<string | null>(accountSession?.userId ?? null);
  const authSuccessRef = useRef<(r: Extract<AccountAuthResult, { ok: true }>) => void>(() => {});
  useEffect(() => {
    const sb = getSupabase();
    if (!sb) return;
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      if (!session || (event !== 'SIGNED_IN' && event !== 'INITIAL_SESSION')) return;
      if (signInHandledFor.current === session.user.id) return;
      signInHandledFor.current = session.user.id;
      completeSignIn(session).then((res) => {
        if (res.ok) {
          authSuccessRef.current(res);
        } else {
          signInHandledFor.current = null;
          showToastMessage(res.error);
        }
      });
    });
    let removeUrlListener: (() => void) | null = null;
    import('@capacitor/core').then(async ({ Capacitor }) => {
      if (!Capacitor.isNativePlatform()) return;
      const { App: CapApp } = await import('@capacitor/app');
      const handle = await CapApp.addListener('appUrlOpen', ({ url }) => {
        handleAuthDeepLink(url).catch(() => {});
      });
      removeUrlListener = () => handle.remove();
    });
    return () => {
      sub.subscription.unsubscribe();
      removeUrlListener?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Signed-in players collect any referral rewards that became due while away.
  useEffect(() => {
    if (!accountSession) return;
    // 1.3.3 challenges: a finish whose answer was lost is resent first, so its reward is collected here too
    flushPendingFinish()
      .catch(() => null)
      .finally(() => collectServerRewards('background').catch(() => {}));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountSession?.userId]);

  /** The server clamped a tampered / impossible balance: apply the same cut locally (never negative). */
  const applyServerClamp = useCallback((uploaded?: number, server?: number) => {
    if (typeof uploaded !== 'number' || typeof server !== 'number' || server >= uploaded) return;
    setState((prev) => ({ ...prev, coins: adoptServerClamp(prev.coins, uploaded, server) }));
  }, []);

  // hardening/iap: a purchase the server could not confirm at once is credited when a later flush
  // (launch, sign-in, cloud sync) gets its "ok"; the receipt is marked credited before this runs.
  useEffect(() => {
    setPurchaseCreditHandler((coins, sku) => {
      const bundle = getMyketCoinBundleByKey(sku as MyketProductKey);
      window.setTimeout(() => setPendingSkus(pendingPurchaseSkus()), 0);
      setState((prev) => ({ ...prev, coins: prev.coins + coins }));
      setCelebration({
        mode: 'purchase',
        rewardType: 'coins',
        amount: coins,
        unitLabel: 'سکه طلایی',
        customBadge: 'خرید امن مایکت',
        customTitle: 'خریدت تأیید شد!',
        sourceLabel: `بسته «${bundle?.title ?? 'سکه'}» با تأیید سرور به خزانه‌ت اضافه شد!`,
        boxKind: 'chest',
        flyCoinsOnClaim: true,
      });
    });
    // 1.3.3: adopt receipts the native shell kept (app killed after payment), then flush
    const syncPurchases = () => {
      adoptNativeReceipts(getAttachedNativeMyketBridge())
        .catch(() => 0)
        .then(() => flushPurchaseReceipts())
        .catch(() => 0)
        .finally(() => setPendingSkus(pendingPurchaseSkus()));
    };
    syncPurchases();
    // the Android bridge attaches asynchronously at launch: look again shortly after
    const lateAdopt = window.setTimeout(syncPurchases, 2500);
    // retry purchases still waiting for the server when the network or the app comes back
    const retry = () => {
      if (!document.hidden) syncPurchases();
    };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      window.clearTimeout(lateAdopt);
      setPurchaseCreditHandler(null);
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, []);
  // 1.3.3: opening the shop syncs today's rewarded-video count with the server's cap (signed in only)
  useEffect(() => {
    if (activeTab !== 'shop' || !accountSession) return;
    let alive = true;
    adRemainingToday('rewarded_shop_coins')
      .then((left) => {
        if (!alive || left === null) return;
        setState((prev) => {
          const watched = syncedVideosWatched(prev.dailyVideoWatched, MAX_DAILY_VIDEOS, left);
          return watched === prev.dailyVideoWatched ? prev : { ...prev, dailyVideoWatched: watched };
        });
      })
      .catch(() => {});
    setPendingSkus(pendingPurchaseSkus());
    return () => {
      alive = false;
    };
  }, [activeTab, accountSession?.userId]);

  // 1.3.3: numeric player id for the profile card (cached; refreshed when the account changes)
  useEffect(() => {
    if (!accountSession) return;
    let alive = true;
    fetchSocialState()
      .then((r) => {
        if (alive && 'state' in r && r.state.meNo) setPlayerNo(r.state.meNo);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [accountSession?.userId]);

  // v1.3.0: reward config (Telegram channel card on/off) + pending Myket receipts
  useEffect(() => {
    fetchRewardConfig().then(setRewardConfig).catch(() => {});
  }, []);
  useEffect(() => {
    if (!accountSession) return;
    flushPurchaseReceipts().catch(() => {});
    // 1.3.3 part 3: story progress follows the account (guest copy joins it; another account's never mixes)
    setStoryOwner(accountSession.userId);
    // 1.3.3: name + avatar follow the account (merge, then push a newer local edit)
    void pullProfile().then(() => {
      if (!onboardingAfterPullRef.current) return;
      onboardingAfterPullRef.current = false;
      if (!getProfile().name) setOnboardingStepState('profile');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountSession?.userId]);
  useEffect(() => {
    const retryProfile = () => {
      if (!document.hidden) void syncProfile();
    };
    window.addEventListener('online', retryProfile);
    document.addEventListener('visibilitychange', retryProfile);
    return () => {
      window.removeEventListener('online', retryProfile);
      document.removeEventListener('visibilitychange', retryProfile);
    };
  }, []);
  useEffect(() => {
    if (!accountSession || !rewardConfig.telegram.enabled) return;
    fetchTelegramRewarded().then((done) => {
      if (done) setTelegramClaimed(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountSession?.userId, rewardConfig.telegram.enabled]);

  // Background debounced cloud sync whenever a player is signed in
  useEffect(() => {
    if (!accountSession) return;
    const t = window.setTimeout(() => {
      syncCloudProgress(accountSession, state)
        .then((res) => {
          if (res.ok) applyServerClamp(res.uploadedCoins, res.serverCoins);
        })
        .catch(() => {});
    }, 1200);
    return () => clearTimeout(t);
  }, [
    accountSession,
    state.coins,
    state.xp,
    state.hearts,
    state.activeCaseId,
    state.freeClueVouchers,
    state.bonusWheelTickets,
    state.dailyChest,
    state.cases,
  ]);

  // Persist downloaded online content store
  useEffect(() => {
    saveDownloadedContent(downloadedContent);
  }, [downloadedContent]);

  // Publish live 3-tier player segmentation snapshot to device & outer mobile shell
  useEffect(() => {
    persistAndPublishSegmentSnapshot(segmentSnapshot);
    setState((prev) => {
      if (prev.playerSegment === segmentSnapshot.segment) return prev;
      return { ...prev, playerSegment: segmentSnapshot.segment };
    });
  }, [segmentSnapshot]);

  // Update lastActiveAt gently on launch AFTER initial segment snapshot captured the prior visit time
  useEffect(() => {
    const now = Date.now();
    setState((prev) => ({ ...prev, lastActiveAt: now }));
  }, []);

  // Silent Background Online Content Check (4-second timeout, zero errors offline or when URL empty)
  useEffect(() => {
    let active = true;
    const runSilentCheck = async () => {
      const result = await checkRemoteContentUpdate(downloadedContent);
      if (!active) return;

      const latestStore = result.updated ? result.store : downloadedContent;
      if (result.updated) {
        setDownloadedContent(latestStore);
      }

      if (shouldShowUpdateAnnouncement(latestStore, state.contentVersionSeen)) {
        const mergedCases = getAllAvailableCases(latestStore);
        const snap = buildSegmentSnapshot(
          mergedCases,
          state,
          latestStore.version,
          Date.now(),
          previousLastActiveAtRef.current
        );
        const newCasesCount = Math.max(
          result.addedCount,
          latestStore.extraCases.length || 3
        );
        setUpdateModal({
          variant: snap.segment === 'completed' ? 'completed' : 'midway',
          seasonOrStageName:
            latestStore.announcementLabel || latestStore.seasonTwoTitle,
          addedCount: newCasesCount,
          activeCaseLabel: snap.activeCaseTitle,
        });
      }
    };

    runSilentCheck();
    return () => {
      active = false;
    };
    // Run once on app launch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Automatic live midnight rollover check for Daily Chest
  useEffect(() => {
    const interval = window.setInterval(() => {
      const now = Date.now();
      setState((prev) => {
        if (now < prev.dailyChest.nextResetAt) return prev;
        const nextChest = reconcileDailyChestState(prev.dailyChest, now);
        if (
          nextChest.currentDay === prev.dailyChest.currentDay &&
          nextChest.claimedToday === prev.dailyChest.claimedToday &&
          nextChest.nextResetAt === prev.dailyChest.nextResetAt
        ) {
          return prev;
        }
        return {
          ...prev,
          dailyChest: nextChest,
        };
      });
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  // Sync audio settings with engine
  useEffect(() => {
    soundEngine.updateSettings(state.audio);
  }, [state.audio]);

  /* ==================== SETTINGS (device preferences) ==================== */
  const updateDeviceSettings = useCallback((patch: Partial<DeviceSettings>) => {
    setDeviceSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  useEffect(() => {
    saveDeviceSettings(deviceSettings);
    soundEngine.setMusicVolume(deviceSettings.musicVolume);
  }, [deviceSettings]);

  useEffect(() => {
    if (deviceSettings.reduceMotion) document.documentElement.dataset.reduceMotion = '1';
    else delete document.documentElement.dataset.reduceMotion;
  }, [deviceSettings.reduceMotion]);

  const phoneNotificationsMounted = useRef(false);
  useEffect(() => {
    // the native bridge mirrors the stored choice at launch; only push real changes here
    if (!phoneNotificationsMounted.current) {
      phoneNotificationsMounted.current = true;
      return;
    }
    setNativeNotificationsEnabled(deviceSettings.phoneNotifications).catch(() => {});
  }, [deviceSettings.phoneNotifications]);

  useEffect(() => {
    getNativeAppVersion().then((v) => {
      if (v) setAppVersion(v);
    });
  }, []);

  // Music: quieter while a case is being read (if enabled in Settings)
  useEffect(() => {
    soundEngine.setMusicDuck(openCaseId !== null && deviceSettings.duckMusicWhileReading ? READING_DUCK_LEVEL : 1);
  }, [openCaseId, deviceSettings.duckMusicWhileReading]);

  // Music: pause while the app is in the background, resume when it comes back
  useEffect(() => {
    const onVisibility = () => soundEngine.setMusicPaused('background', document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    let removeAppState: (() => void) | null = null;
    let cancelled = false;
    import('@capacitor/core').then(async ({ Capacitor }) => {
      if (!Capacitor.isNativePlatform() || cancelled) return;
      const { App: CapApp } = await import('@capacitor/app');
      const handle = await CapApp.addListener('appStateChange', ({ isActive }) => {
        soundEngine.setMusicPaused('background', !isActive);
      });
      if (cancelled) handle.remove();
      else removeAppState = () => handle.remove();
    }).catch(() => {});
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      removeAppState?.();
    };
  }, []);

  // Mirror state machine to document.body.dataset.state
  useEffect(() => {
    document.body.dataset.state = showIntro ? 'title' : 'playing';
  }, [showIntro]);

  // Mobile fullscreen request on first tap (safe & non-blocking)
  const handleFirstInteraction = useCallback(() => {
    soundEngine.unlockAndStartAmbience();
    if (fullscreenAttempted) return;
    setFullscreenAttempted(true);
    const isTouchMobile =
      typeof window !== 'undefined' &&
      window.innerWidth <= 520 &&
      'ontouchstart' in window;
    if (isTouchMobile && document.documentElement.requestFullscreen && !document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  }, [fullscreenAttempted]);

  const markUpdateVersionSeen = useCallback(() => {
    setDownloadedContent((prev) => ({
      ...prev,
      seenVersion: prev.version,
    }));
    setState((prev) => ({
      ...prev,
      contentVersionSeen: Math.max(prev.contentVersionSeen, downloadedContent.version),
    }));
  }, [downloadedContent.version]);

  const handleNotifySeasonTwo = () => {
    showToastMessage('عالی! به محض باز شدن فصل ۲ «عمارت متروکه» به تو خبر می‌دهیم.');
  };

  /* ==================== DAILY CHEST ==================== */

  const chestClaimingRef = useRef(false);
  const handleClaimDailyChest = async () => {
    if (state.dailyChest.claimedToday || chestClaimingRef.current) return;
    let day = state.dailyChest.currentDay;
    let reward = getDailyChestReward(day);
    // 1.3.2: signed in + online → the server decides (once per Tehran day, its own 7-day cycle);
    // offline / signed out / server trouble → local chest as before (bounded by the cloud-save guard)
    if (accountSession) {
      chestClaimingRef.current = true;
      const server = await claimDailyChestOnServer(day).catch(() => ({ status: 'fallback' as const }));
      chestClaimingRef.current = false;
      if (server.status === 'already_claimed') {
        setState((prev) => ({
          ...prev,
          dailyChest: {
            ...prev.dailyChest,
            currentDay: server.day,
            claimedToday: true,
            nextResetAt: getNextMidnightTimestamp(Date.now()),
          },
        }));
        soundEngine.playWrongBuzz();
        showToastMessage(SERVER_CHEST_ALREADY_CLAIMED_FA);
        return;
      }
      if (server.status === 'ok') {
        day = server.day;
        reward = server.coins;
      }
    }
    const claimedDay = day;
    setState((prev) => {
      if (prev.dailyChest.claimedToday) return prev;
      return {
        ...prev,
        coins: prev.coins + reward,
        dailyChest: {
          ...prev.dailyChest,
          currentDay: claimedDay,
          claimedToday: true,
          nextResetAt: getNextMidnightTimestamp(Date.now()),
        },
      };
    });
    setCelebration({
      mode: 'reward',
      rewardType: 'coins',
      amount: reward,
      unitLabel: 'سکه طلایی',
      sourceLabel: `صندوق روز ${toPersianDigits(claimedDay)} با موفقیت باز شد!`,
      boxKind: 'chest',
      flyCoinsOnClaim: true,
    });
  };

  /* ==================== UNIFIED AD NETWORK DISPATCHER ==================== */

  const grantRewardedVideoCompletion = useCallback((cfg: RewardVideoConfig) => {
    if (cfg.kind === 'wheel_bonus') {
      setState((prev) => ({
        ...prev,
        luckyWheelAdUsedForWindowAt: prev.luckyWheelNextSpinAt || Date.now(),
      }));
      setVideoSpinTriggerKey((k) => k + 1);
      return;
    }

    setState((prev) => {
      if (cfg.kind === 'double_chest') {
        return {
          ...prev,
          coins: prev.coins + cfg.rewardCoins,
          dailyChest: {
            ...prev.dailyChest,
            claimedToday: true,
            doubledToday: true,
          },
        };
      }
      if (cfg.kind === 'daily_ad') {
        return {
          ...prev,
          coins: prev.coins + cfg.rewardCoins,
          dailyVideoWatched: Math.min(MAX_DAILY_VIDEOS, prev.dailyVideoWatched + 1),
        };
      }
      return {
        ...prev,
        hearts: prev.maxHearts,
      };
    });

    if (cfg.rewardCoins > 0) {
      setCelebration({
        mode: 'reward',
        rewardType: 'coins',
        amount: cfg.rewardCoins,
        unitLabel: 'سکه طلایی',
        sourceLabel:
          cfg.kind === 'double_chest'
            ? 'پاداش دو برابر صندوق روزانه به حسابت واریز شد!'
            : 'پاداش تماشای ویدیوی جایزه‌دار به حسابت واریز شد!',
        boxKind: cfg.kind === 'double_chest' ? 'chest' : 'gift',
        flyCoinsOnClaim: true,
      });
    } else {
      setCelebration({
        mode: 'reward',
        rewardType: 'focus',
        amount: MAX_HEARTS,
        unitLabel: 'لامپ تمرکز',
        sourceLabel: 'تمام ۵ لامپ تمرکز تو دوباره پرنور و آماده شدند!',
        boxKind: 'gift',
        flyCoinsOnClaim: false,
      });
    }
  }, []);

  /** 1.3.3: the shop video count follows the server's daily cap (never gives videos back). */
  const markShopVideosExhausted = useCallback(() => {
    setState((prev) =>
      prev.dailyVideoWatched >= MAX_DAILY_VIDEOS ? prev : { ...prev, dailyVideoWatched: MAX_DAILY_VIDEOS }
    );
  }, []);

  const handleRequestRewardedAd = async (
    kind: 'double_chest' | 'daily_ad' | 'heart_refill' | 'wheel_bonus'
  ) => {
    // 1.3.3: one rewarded video at a time (a double tap never starts two ads / two rewards)
    if (rewardedAdBusyRef.current) return;
    rewardedAdBusyRef.current = true;
    try {
      await runRewardedAd(kind);
    } catch {
      setAdLoadingPlacement(null);
      showToastMessage(AD_FAILURE_TOAST_FA);
    } finally {
      rewardedAdBusyRef.current = false;
    }
  };

  const runRewardedAd = async (
    kind: 'double_chest' | 'daily_ad' | 'heart_refill' | 'wheel_bonus'
  ) => {
    const placementMap: Record<
      typeof kind,
      Exclude<AdPlacementKey, 'interstitial_post_case'>
    > = {
      daily_ad: 'rewarded_shop_coins',
      double_chest: 'rewarded_double_chest',
      wheel_bonus: 'rewarded_wheel_bonus_spin',
      heart_refill: 'rewarded_focus_refill',
    };
    const placement = placementMap[kind];

    const reward = getDailyChestReward(state.dailyChest.currentDay);
    const cfg: RewardVideoConfig =
      kind === 'double_chest'
        ? {
            kind,
            rewardCoins: reward,
            rewardHearts: 0,
            title: `دو برابر کردن جایزه صندوق (+${toPersianDigits(reward)} سکه)`,
          }
        : kind === 'daily_ad'
        ? {
            kind,
            rewardCoins: 30,
            rewardHearts: 0,
            title: 'پاداش تماشای ویدیوی جایزه‌دار (+۳۰ سکه)',
          }
        : kind === 'wheel_bonus'
        ? {
            kind,
            rewardCoins: 0,
            rewardHearts: 0,
            title: '۱ چرخش اضافه در گردونه شانس کارآگاهی',
          }
        : {
            kind,
            rewardCoins: 0,
            rewardHearts: MAX_HEARTS,
            title: 'شارژ کامل ۵ لامپ تمرکز',
          };

    const coinBearing = kind === 'daily_ad' || kind === 'double_chest';
    if (accountSession && coinBearing) {
      setAdLoadingPlacement(placement);
      const allowed = await adQuotaAllows(placement);
      if (!allowed) {
        setAdLoadingPlacement(null);
        if (kind === 'daily_ad') markShopVideosExhausted();
        showToastMessage(AD_DAILY_LIMIT_TOAST_FA);
        return;
      }
    }

    setAdLoadingPlacement(placement);
    const outcome = await requestRewardedAd(placement, { simulateFailure: simulateAdFailure });
    setAdLoadingPlacement(null);
    if (accountSession && coinBearing && outcome.action === 'completed_native') {
      // hardening/iap: the server's daily cap is binding (offline / server trouble still fails open;
      // the cloud-save budget bounds that case)
      const report = await reportAdReward(placement, cfg.rewardCoins).catch(() => 'offline' as const);
      if (adRewardGrantDecision(report) === 'limit') {
        if (kind === 'daily_ad') markShopVideosExhausted();
        showToastMessage(AD_DAILY_LIMIT_TOAST_FA);
        return;
      }
    }

    if (outcome.action === 'failed') {
      soundEngine.playWrongBuzz();
      showToastMessage(outcome.errorMessage ?? AD_FAILURE_TOAST_FA);
      return;
    }

    if (outcome.action === 'completed_native') {
      grantRewardedVideoCompletion(cfg);
      return;
    }

    // Browser preview fallback: clean 15-second rewarded preview overlay
    setVideoOverlay(cfg);
  };

  const handleCompleteRewardVideo = () => {
    if (!videoOverlay) return;
    const cfg = videoOverlay;
    setVideoOverlay(null);
    grantRewardedVideoCompletion(cfg);
  };

  const handleCancelRewardVideo = (closedEarly: boolean) => {
    setVideoOverlay(null);
    if (closedEarly) {
      soundEngine.playWrongBuzz();
      showToastMessage(AD_FAILURE_TOAST_FA);
    }
  };

  /* ==================== 12-SLICE LUCKY WHEEL ==================== */

  const handleWheelSpinStart = async (mode: WheelSpinMode): Promise<WheelSpinStartResult> => {
    // local checks first (same rules as before)
    if (mode === 'free' && !isLuckyWheelReady(state.luckyWheelNextSpinAt, Date.now())) return false;
    if (mode === 'ticket' && state.bonusWheelTickets <= 0) return false;
    if (mode === 'coins' && state.coins < LUCKY_WHEEL_INSTANT_SPIN_COST) {
      soundEngine.playWrongBuzz();
      showToastMessage(`سکه کافی نداری! برای چرخش فوری به ۱۵۰ سکه نیاز است.`);
      return false;
    }

    // 1.3.2: signed in + online → the server picks the prize and enforces the cooldown on server time;
    // offline / signed out / server trouble → local pick as before (bounded by the cloud-save guard)
    let sliceIndex: number | undefined;
    let serverNextFreeAt = 0;
    if (accountSession) {
      const server = await spinWheelOnServer(mode).catch(() => ({ status: 'fallback' as const }));
      if (server.status === 'refused') {
        if (server.reason === 'cooldown' && server.nextFreeAt > 0) {
          setState((prev) => ({ ...prev, luckyWheelNextSpinAt: server.nextFreeAt, luckyWheelAdUsedForWindowAt: 0 }));
        }
        soundEngine.playWrongBuzz();
        showToastMessage(SERVER_WHEEL_REFUSAL_FA[server.reason]);
        return false;
      }
      if (server.status === 'ok') {
        sliceIndex = server.sliceIndex;
        serverNextFreeAt = server.nextFreeAt;
      }
    }

    const now = Date.now();
    if (mode === 'free') {
      const nextAt = serverNextFreeAt > now ? serverNextFreeAt : now + LUCKY_WHEEL_COOLDOWN_MS;
      setState((prev) => ({
        ...prev,
        luckyWheelNextSpinAt: nextAt,
        luckyWheelAdUsedForWindowAt: 0,
      }));
      return { allowed: true, sliceIndex };
    }

    if (mode === 'ticket') {
      setState((prev) => ({
        ...prev,
        bonusWheelTickets: Math.max(0, prev.bonusWheelTickets - 1),
      }));
      return { allowed: true, sliceIndex };
    }

    if (mode === 'coins') {
      noteSpend(LUCKY_WHEEL_INSTANT_SPIN_COST, 'wheel_spin');
      setState((prev) => ({
        ...prev,
        coins: Math.max(0, prev.coins - LUCKY_WHEEL_INSTANT_SPIN_COST),
      }));
      return { allowed: true, sliceIndex };
    }

    // video_bonus already validated by rewarded ad completion
    return { allowed: true, sliceIndex };
  };

  const handleWheelSpinComplete = (slice: WheelSlice) => {
    if (slice.kind === 'empty') {
      setCelebration({
        mode: 'pooch',
        rewardType: 'pooch',
        amount: 0,
        unitLabel: 'پوچ',
      });
      return;
    }

    if (slice.kind === 'coins' || slice.kind === 'jackpot') {
      setState((prev) => ({
        ...prev,
        coins: prev.coins + slice.amount,
      }));
      setCelebration({
        mode: 'reward',
        rewardType: 'coins',
        amount: slice.amount,
        unitLabel: 'سکه طلایی',
        sourceLabel:
          slice.kind === 'jackpot'
            ? 'جک‌پات طلایی گردونه شانس کارآگاهی برای تو شد!'
            : 'از گردونه شانس کارآگاهی برنده شدی!',
        boxKind: slice.kind === 'jackpot' ? 'chest' : 'gift',
        flyCoinsOnClaim: true,
      });
      return;
    }

    if (slice.kind === 'hearts') {
      setState((prev) => ({
        ...prev,
        hearts: Math.min(prev.maxHearts, prev.hearts + slice.amount),
      }));
      setCelebration({
        mode: 'reward',
        rewardType: 'focus',
        amount: slice.amount,
        unitLabel: 'لامپ تمرکز',
        sourceLabel: 'انرژی تمرکزت از گردونه شانس شارژ شد!',
        boxKind: 'gift',
        flyCoinsOnClaim: false,
      });
      return;
    }

    if (slice.kind === 'clue') {
      setState((prev) => ({
        ...prev,
        freeClueVouchers: prev.freeClueVouchers + slice.amount,
      }));
      setCelebration({
        mode: 'reward',
        rewardType: 'clue_voucher',
        amount: slice.amount,
        unitLabel: 'سرنخ رایگان',
        sourceLabel: 'در هر پرونده می‌توانی بدون خرج سکه از سرنخ رایگان استفاده کنی!',
        boxKind: 'gift',
        flyCoinsOnClaim: false,
      });
    }
  };

  /* ==================== GIFT / REFERRAL & REAL COIN GEAR SHOP ==================== */

  const handleRedeemReferralCode = async (
    code: string
  ): Promise<{ ok: boolean; message: string }> => {
    const cleaned = code.trim().toUpperCase();
    // v1.3.0: long codes (ZP-XXXX-…) are server gift codes, even when typed into this box.
    if (classifyRedeemCode(cleaned, VALID_GIFT_REFERRAL_CODES) === 'gift') {
      return handleRedeemGiftCode(cleaned);
    }
    // Static promo gift codes stay local (one use per player state).
    if (VALID_GIFT_REFERRAL_CODES[cleaned]) {
      const res = validateReferralCode(cleaned, state);
      if (!res.ok) return { ok: false, message: res.error };
      setState((prev) => ({
        ...prev,
        coins: prev.coins + res.reward,
        referrals: {
          ...prev.referrals,
          redeemedCodes: [...prev.referrals.redeemedCodes, res.code],
        },
      }));
      setCelebration({
        mode: 'reward',
        rewardType: 'coins',
        amount: res.reward,
        unitLabel: 'سکه طلایی',
        sourceLabel: `${res.label} (${res.code}) با موفقیت در حساب تو ثبت شد!`,
        boxKind: 'gift',
        flyCoinsOnClaim: true,
      });
      return {
        ok: true,
        message: `کد ${res.code} با موفقیت ثبت شد و ${toPersianDigits(res.reward)} سکه اضافه گردید!`,
      };
    }

    if (!cleaned) return { ok: false, message: 'لطفاً یک کد دعوت معتبر وارد کن.' };
    if (!accountSession) {
      return {
        ok: false,
        message: 'برای ثبت کد دعوت، اول از تنظیمات با حساب گوگل وارد شو.',
      };
    }
    if (cleaned === accountSession.inviteCode) {
      return { ok: false, message: 'نمی‌توانی کد دعوت خودت را ثبت کنی.' };
    }

    // Friend invite codes are validated and rewarded only by the server.
    const res = await redeemReferralOnServer(cleaned);
    if (!res.ok) return { ok: false, message: res.error };
    await collectServerRewards('referral');
    return {
      ok: true,
      message: `کد دعوت ثبت شد و ${toPersianDigits(res.reward)} سکه اضافه گردید!`,
    };
  };

  /* ==================== v1.3.0 SERVER GIFT CODES & TELEGRAM CHANNEL REWARD ==================== */

  const handleRedeemGiftCode = async (code: string): Promise<{ ok: boolean; message: string }> => {
    if (!code.trim()) return { ok: false, message: 'لطفاً کد هدیه را وارد کن.' };
    if (!accountSession) {
      return { ok: false, message: 'برای ثبت کد هدیه اول از تنظیمات با حساب گوگل وارد شو.' };
    }
    const res = await redeemGiftCode(code);
    if (!res.ok) return { ok: false, message: res.message };
    // coins arrive through the one-time server claim (a retry can never pay twice)
    await collectServerRewards('gift');
    return {
      ok: true,
      message: res.duplicate
        ? 'این کد قبلاً برای حسابت ثبت شده بود؛ سکه‌اش را گرفته‌ای.'
        : `کد هدیه ثبت شد و ${toPersianDigits(res.reward)} سکه اضافه گردید!`,
    };
  };

  const openTelegramUrl = (url: string) => {
    if (!isSafeTelegramUrl(url)) return;
    const m = url.match(/^https:\/\/t\.me\/([A-Za-z0-9_]+)(?:\?start=(zp[0-9a-f]{24}))?$/);
    const deepLink = m ? `tg://resolve?domain=${m[1]}${m[2] ? `&start=${m[2]}` : ''}` : url;
    openStorePage(deepLink, url).catch(() => {});
  };

  const handleJoinTelegramChannel = () => {
    const channel = rewardConfig.telegram.channel;
    if (!rewardConfig.telegram.enabled || !channel) return;
    openTelegramUrl(`https://t.me/${channel}`);
  };

  const handleClaimTelegramReward = async (): Promise<{ ok: boolean; message: string }> => {
    if (!accountSession) {
      return { ok: false, message: 'برای گرفتن جایزه کانال اول از تنظیمات با حساب گوگل وارد شو.' };
    }
    const res = await claimTelegramReward();
    if (res.ok) {
      setTelegramClaimed(true);
      if (res.duplicate) return { ok: true, message: 'جایزه عضویت این حساب قبلاً پرداخت شده است.' };
      await collectServerRewards('telegram');
      return { ok: true, message: `جایزه عضویت کانال (${toPersianDigits(res.reward)} سکه) واریز شد!` };
    }
    if (res.error === 'tg_already_used' || res.error === 'already_claimed') setTelegramClaimed(true);
    if (res.error !== 'not_linked') return { ok: false, message: res.message };
    // first time: link this Telegram account through the bot (one-time code, 20 minutes)
    const link = await startTelegramLink();
    if (!link.ok) {
      if (link.error === 'already_claimed') setTelegramClaimed(true);
      return { ok: false, message: link.message };
    }
    openTelegramUrl(link.botUrl);
    return {
      ok: true,
      message: 'ربات تلگرام باز شد؛ آن‌جا «Start» را بزن، بعد به بازی برگرد و دوباره «دریافت جایزه» را بزن.',
    };
  };

  const handleSimulateInviteShare = () => {
    if (!accountSession?.inviteCode) {
      setAccountModalMode('register');
      return;
    }
    const shareText = `در بازی کارآگاهی «زاویه پنهان» با کد دعوت ${accountSession.inviteCode} وارد شو و ۸۰ سکه رایگان بگیر!`;
    const nav = navigator as Navigator & { share?: (d: { text: string }) => Promise<void> };
    if (nav.share) {
      nav.share({ text: shareText }).catch(() => {});
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(shareText).catch(() => {});
      showToastMessage('متن دعوت کپی شد؛ برای دوستت بفرست.');
    }
  };

  const handlePurchaseGear = (itemId: DetectiveGearItem['id']) => {
    const verdict = evaluateGearPurchase(itemId, state);
    if (!verdict.ok) {
      soundEngine.playWrongBuzz();
      showToastMessage(verdict.message);
      return;
    }

    const item = verdict.item;
    noteSpend(item.coinPrice, `gear:${item.id}`);
    setState((prev) => ({
      ...prev,
      coins: Math.max(0, prev.coins - item.coinPrice),
      hearts: item.grantFocusFull ? prev.maxHearts : prev.hearts,
      freeClueVouchers: prev.freeClueVouchers + (item.grantClueVouchers ?? 0),
      bonusWheelTickets: prev.bonusWheelTickets + (item.grantWheelTickets ?? 0),
    }));

    if (item.id === 'focus-refill-5') {
      setCelebration({
        mode: 'purchase',
        rewardType: 'focus',
        amount: MAX_HEARTS,
        unitLabel: 'لامپ تمرکز کامل',
        boxKind: 'gift',
      });
    } else if (item.id === 'clue-pack-3') {
      setCelebration({
        mode: 'purchase',
        rewardType: 'clue_voucher',
        amount: 3,
        unitLabel: 'سرنخ رایگان',
        boxKind: 'gift',
      });
    } else if (item.id === 'wheel-ticket-1') {
      setCelebration({
        mode: 'purchase',
        rewardType: 'wheel_ticket',
        amount: 1,
        unitLabel: 'بلیت گردونه شانس',
        boxKind: 'gift',
      });
    } else {
      setCelebration({
        mode: 'purchase',
        rewardType: 'pro_pack',
        amount: 2,
        unitLabel: 'سرنخ رایگان',
        secondaryLabel: 'به همراه شارژ کامل ۵ از ۵ لامپ تمرکز',
        boxKind: 'chest',
      });
    }
  };

  /* ==================== REAL-MONEY MYKET COIN BUNDLES BRIDGE ==================== */

  const handlePurchaseCoinBundle = async (productKey: MyketProductKey) => {
    // 1.3.3: one purchase at a time (a double tap never opens two payment flows)
    if (purchasingBundleKey || purchaseBusyRef.current) return;
    // 1.3.3: a paid pack of this kind still waits for the server: check again instead of paying twice
    if (pendingPurchaseSkus().includes(productKey)) {
      showToastMessage('خرید قبلی این بسته در حال بررسیه؛ به‌محض تأیید، سکه‌ها خودکار اضافه می‌شن.');
      flushPurchaseReceipts()
        .catch(() => 0)
        .finally(() => setPendingSkus(pendingPurchaseSkus()));
      return;
    }
    purchaseBusyRef.current = true;
    try {
      await runCoinBundlePurchase(productKey);
    } finally {
      purchaseBusyRef.current = false;
      setLivePurchaseActive(false);
      setPurchaseVerifying(false);
      setPurchasingBundleKey(null);
      setPendingSkus(pendingPurchaseSkus());
    }
  };

  const runCoinBundlePurchase = async (productKey: MyketProductKey) => {
    const nativeBridge = getAttachedNativeMyketBridge();
    const hasActiveGateway = Boolean(nativeBridge) || simulateMyketPurchase;
    if (hasActiveGateway) {
      setPurchasingBundleKey(productKey);
    }

    setLivePurchaseActive(true);
    const outcome = await initiateMyketBundlePurchase(productKey, {
      simulateSuccess: simulateMyketPurchase,
    });
    setPurchasingBundleKey(null);

    if (outcome.status === 'unavailable_in_browser') {
      showToastMessage(outcome.message);
      return;
    }

    if (outcome.status === 'failed') {
      soundEngine.playWrongBuzz();
      showToastMessage(outcome.message);
      return;
    }

    // hardening/iap: a real (native) purchase is credited only after the server accepted its signed
    // receipt (signed in: verified + recorded in the ledger; signed out: signature check). A fake
    // billing answer (Lucky Patcher style) has no valid receipt and adds nothing.
    if (outcome.status === 'verified' && outcome.mode === 'native') {
      if (!outcome.receipt) {
        soundEngine.playWrongBuzz();
        showToastMessage(MYKET_RECEIPT_INVALID_TOAST_FA);
        return;
      }
      setPurchasingBundleKey(productKey);
      setPurchaseVerifying(true);
      const decision = await confirmPurchaseReceipt({ ...outcome.receipt, coins: outcome.bundle.coins }).catch(
        () => 'defer' as const
      );
      // 1.3.3: the receipt now lives in the JS queue / credited set: drop the native copy
      void nativeBridge?.ackPurchase?.(outcome.receipt.token).catch(() => undefined);
      setPurchaseVerifying(false);
      setPurchasingBundleKey(null);
      if (decision === 'duplicate') return; // already known on this device: credited once by the queue
      if (decision === 'already_credited') {
        showToastMessage('این خرید قبلاً تأیید شده و سکه‌هاش به خزانه‌ت اضافه شده.');
        return;
      }
      if (decision === 'reject') {
        soundEngine.playWrongBuzz();
        showToastMessage(MYKET_RECEIPT_INVALID_TOAST_FA);
        return;
      }
      if (decision === 'defer') {
        showToastMessage(MYKET_RECEIPT_DEFERRED_TOAST_FA);
        return;
      }
    }

    // Verified payment confirmation ONLY -> grant coins + Fireworks & Thank-You Modal
    setState((prev) => ({
      ...prev,
      coins: prev.coins + outcome.bundle.coins,
    }));

    setCelebration({
      mode: 'purchase',
      rewardType: 'coins',
      amount: outcome.bundle.coins,
      unitLabel: 'سکه طلایی',
      customBadge: 'خرید امن مایکت',
      customTitle: 'ممنون از خریدت کارآگاه!',
      sourceLabel: `بسته «${outcome.bundle.title}» با تأیید درگاه مایکت به خزانه‌ت اضافه شد!`,
      boxKind: 'chest',
      flyCoinsOnClaim: true,
    });
  };

  /* ==================== OPTIONAL CLOUD ACCOUNT & SAVE HANDLERS ==================== */

  /** Claims server-side rewards (account bonus, referral bonuses) exactly once and adds them. */
  const collectServerRewards = useCallback(
    async (context: 'login' | 'referral' | 'background' | 'gift' | 'telegram' | 'challenge') => {
      const claim = await claimServerCoinGrants();
      if (!claim) return;
      setState((prev) => ({
        ...prev,
        coins: prev.coins + claim.total,
        accountLinkBonusClaimed:
          prev.accountLinkBonusClaimed || claim.reasons.includes('account_link'),
        referrals: {
          ...prev.referrals,
          friendsJoined: claim.friendsJoined,
          friendsSolved: claim.friendsSolved,
          coinsEarned: claim.referralCoins,
        },
      }));
      if (claim.total <= 0) return;
      const isLinkBonus = claim.reasons.includes('account_link');
      setCelebration({
        mode: 'reward',
        rewardType: 'coins',
        amount: claim.total,
        unitLabel: 'سکه هدیه',
        ...(isLinkBonus
          ? {
              customBadge: 'ذخیره ابری فعال شد',
              customTitle: 'حساب کاربریت ثبت شد!',
              sourceLabel: 'حساب کاربریت ثبت شد! پیشرفتت از الان امنه',
            }
          : {
              sourceLabel:
                context === 'referral'
                  ? 'جایزه کد دعوت دوستت واریز شد!'
                  : context === 'gift'
                  ? 'کد هدیه ثبت شد و سکه‌هایش واریز شد!'
                  : context === 'telegram'
                  ? 'جایزه عضویت در کانال تلگرام واریز شد!'
                  : context === 'challenge' || claim.reasons.includes('challenge')
                  ? 'جایزه چالش با تأیید سرور واریز شد!'
                  : 'جایزه دعوت دوستانت واریز شد!',
            }),
        boxKind: 'gift',
        flyCoinsOnClaim: true,
      });
    },
    []
  );

  const onboardingStepRef = useRef(onboardingStep);
  onboardingStepRef.current = onboardingStep;
  // 1.3.3 paid rename: a charge the server confirmed is taken from the local balance once per nonce
  useEffect(() => {
    setNameChargeHandler((charged) => {
      setState((prev) => ({ ...prev, coins: Math.max(0, prev.coins - charged) }));
    });
    return () => setNameChargeHandler(null);
  }, []);
  const prepareRename = useCallback(async () => {
    if (!accountSession) return;
    const res = await syncCloudProgress(accountSession, latestStateRef.current, { force: true });
    if (res.ok) applyServerClamp(res.uploadedCoins, res.serverCoins);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountSession, applyServerClamp]);
  const chargeLocalRename = useCallback((cost: number) => {
    setState((prev) => ({ ...prev, coins: Math.max(0, prev.coins - cost) }));
  }, []);

  const handleAccountAuthSuccess = async (result: Extract<AccountAuthResult, { ok: true }>) => {
    setAccountModalMode(null);
    setAccountSession(result.session);

    const baseState = result.restoredSnapshot
      ? mergeCloudSnapshotIntoPlayerState(state, result.restoredSnapshot)
      : state;
    setState({ ...baseState, cloudPromptDismissed: true });

    // 1.3.3 onboarding: after a Gmail sign-in, the account's name ends it; otherwise only the name box opens
    if (onboardingStepRef.current) {
      await pullProfile().catch(() => {});
      const next = stepAfterSignIn(onboardingStepRef.current, Boolean(getProfile().name));
      setOnboardingStep(next);
    }

    const hadBonus = baseState.accountLinkBonusClaimed;
    await collectServerRewards('login');
    if (hadBonus || result.restoredSnapshot) {
      soundEngine.playCoinClink();
      showToastMessage('ورود موفق! پیشرفت و سکه‌هایت با ذخیره ابری همگام شد.');
    }
  };

  authSuccessRef.current = (r) => {
    handleAccountAuthSuccess(r).catch(() => {});
  };

  const handleSyncCloudNow = async () => {
    if (!accountSession || cloudSyncing) return;
    setCloudSyncing(true);
    const res = await syncCloudProgress(accountSession, state, { force: true });
    setCloudSyncing(false);
    if (res.ok) applyServerClamp(res.uploadedCoins, res.serverCoins);

    if (res.ok) {
      setAccountSession((prev) => (prev ? { ...prev, lastSyncedAt: res.syncedAt } : null));
      soundEngine.playCoinClink();
      showToastMessage('ذخیره ابری با موفقیت همگام‌سازی شد!');
    } else {
      soundEngine.playWrongBuzz();
      showToastMessage(res.error);
    }
  };

  /** 1.3.3: a co-op room was solved: collect the server's capped co-op bonus (coin grants) */
  const handleChallengeReward = useCallback(() => {
    window.setTimeout(() => {
      collectServerRewards('challenge').catch(() => {});
    }, 400);
  }, [collectServerRewards]);

  const handleCoopSolved = useCallback(() => {
    window.setTimeout(() => {
      collectServerRewards('background').catch(() => {});
    }, 800);
  }, [collectServerRewards]);

  const handleLogoutAccount = () => {
    logoutCloudAccount().catch(() => {});
    setStoryOwner(null);
    clearCachedSocial();
    clearCachedClubs();
    setPlayerNo(null);
    setSocialOpen(false);
    clearSpendQueue();
    setTelegramClaimed(false);
    setAccountSession(null);
    showToastMessage('از حساب کاربری خارج شدی؛ پیشرفت محلی تو همچنان محفوظ است.');
  };

  /* ==================== NOTIFICATION INBOX ==================== */

  const inboxState = useInboxState();
  const inboxUnread = unreadCount(inboxState);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [inboxPreview, setInboxPreview] = useState<InboxNotification | null>(null);
  const inboxUserId = accountSession?.userId ?? null;
  const [pendingCoinClaim, setPendingCoinClaim] = useState(false);

  const inboxPreviewEnabledRef = useRef(deviceSettings.inboxPreview);
  inboxPreviewEnabledRef.current = deviceSettings.inboxPreview;

  // Music: silent while the (browser preview) rewarded video overlay is on screen
  useEffect(() => {
    soundEngine.setMusicPaused('preview_ad', videoOverlay !== null);
  }, [videoOverlay]);

  const handleFreshNotifications = useCallback(
    (fresh: InboxNotification[]) => {
      const newest = [...fresh].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
      if (newest && inboxPreviewEnabledRef.current) setInboxPreview(newest);
      // a server coin grant arrived while playing: collect it (outside a case, see effect below)
      if (accountSession && fresh.some((n) => n.kind === 'coin')) setPendingCoinClaim(true);
    },
    [accountSession]
  );

  useInboxSync(inboxUserId, !showIntro, handleFreshNotifications);

  useEffect(() => {
    if (openCaseId !== null || !pendingCoinClaim || !accountSession) return;
    setPendingCoinClaim(false);
    collectServerRewards('background').catch(() => {});
  }, [openCaseId, accountSession, pendingCoinClaim, collectServerRewards]);

  const openInbox = useCallback(() => {
    setInboxPreview(null);
    setInboxOpen(true);
  }, []);
  const dismissInboxPreview = useCallback(() => setInboxPreview(null), []);
  const closeInbox = useCallback(() => {
    setInboxOpen(false);
    markInboxRead('all', inboxUserId);
  }, [inboxUserId]);
  const markAllInboxRead = useCallback(() => markInboxRead('all', inboxUserId), [inboxUserId]);
  const handleInboxItemTap = useCallback(
    (item: InboxNotification) => {
      markInboxRead([item.id], inboxUserId);
      if (item.kind === 'case') {
        setInboxOpen(false);
        handleSelectTab('stages');
      }
    },
    [inboxUserId, handleSelectTab]
  );

  /* ==================== CASE GAMEPLAY HANDLERS ==================== */

  const handleRecordQuestion = (
    caseId: number,
    question: string,
    verdict: VerdictType,
    hint: string | undefined,
    source: 'gemini' | 'offline',
    meta?: RecordQuestionMeta
  ) => {
    notePlayActivity(caseId, playCtx.device, playCtx.build || undefined);
    const caseObj = allCases.find((c) => c.id === caseId);
    if (!caseObj) return;

    setState((prev) => {
      const current = prev.cases[caseId] ?? createInitialCaseProgress(caseId);
      // idempotent: the same message id is never recorded (or counted) twice
      const next = appendQuestionTurn(current, caseObj.maxQuestions, {
        question,
        verdict,
        hint,
        source,
        ...meta,
      });
      if (next === current) return prev;
      return {
        ...prev,
        activeCaseId: caseId,
        cases: { ...prev.cases, [caseId]: next },
      };
    });
  };

  /** v1.3.0 anti-cheat: signed-in players report local coin spends to the server ledger. */
  const noteSpend = (amount: number, reason: string) => {
    if (accountSession && amount > 0) recordCoinSpend(amount, reason);
  };

  const handleUnlockClue = (
    caseId: number,
    clueIndex: number,
    cost: number,
    text: string
  ): boolean => {
    const canUseFreeVoucher = state.freeClueVouchers > 0;
    if (!canUseFreeVoucher && state.coins < cost) return false;
    const alreadyUnlocked = (state.cases[caseId]?.unlockedClues ?? []).includes(clueIndex);
    if (!canUseFreeVoucher && !alreadyUnlocked) noteSpend(cost, 'clue');

    setState((prev) => {
      const useVoucher = prev.freeClueVouchers > 0;
      if (!useVoucher && prev.coins < cost) return prev;
      const current = prev.cases[caseId] ?? createInitialCaseProgress(caseId);
      if (current.unlockedClues.includes(clueIndex)) return prev;
      return {
        ...prev,
        coins: useVoucher ? prev.coins : prev.coins - cost,
        freeClueVouchers: useVoucher ? prev.freeClueVouchers - 1 : prev.freeClueVouchers,
        cases: {
          ...prev.cases,
          [caseId]: {
            ...current,
            unlockedClues: [...current.unlockedClues, clueIndex].sort((a, b) => a - b),
            feed: [
              ...current.feed,
              {
                id: `clue-${caseId}-${clueIndex}-${makeFeedId('clue').slice(5)}`,
                kind: 'clue',
                clueIndex,
                text,
              },
            ],
          },
        },
      };
    });

    if (canUseFreeVoucher) {
      showToastMessage('۱ سرنخ رایگان مصرف شد — هیچ سکه‌ای کم نشد!');
    }
    return true;
  };

  const handleRecordWrongVerdict = (caseId: number, attempt: string, feedback: string) => {
    notePlayActivity(caseId, playCtx.device, playCtx.build || undefined);
    setState((prev) => {
      const nextHearts = Math.max(0, prev.hearts - 1);
      const current = prev.cases[caseId] ?? createInitialCaseProgress(caseId);
      return {
        ...prev,
        hearts: nextHearts,
        cases: {
          ...prev.cases,
          [caseId]: {
            ...current,
            wrongAttempts: (current.wrongAttempts ?? 0) + 1,
            feed: [
              ...current.feed,
              {
                id: makeFeedId('wrong'),
                kind: 'wrong_answer',
                attempt,
                feedback,
                remainingHearts: nextHearts,
                createdAt: Date.now(),
              },
            ],
          },
        },
      };
    });
  };

  const handleSolveCase = (caseId: number): CaseSolveSummary => {
    const caseObj = allCases.find((c) => c.id === caseId) ?? allCases[0];
    const current = state.cases[caseId] ?? createInitialCaseProgress(caseId);
    const wrongAttempts = current.wrongAttempts ?? 0;
    const cluesUsed = current.unlockedClues.length;
    if (!current.solved) notePlaySolved(caseId, current.questionsUsed);

    const rewards = calculateCaseRewards(
      caseObj,
      current.questionsUsed,
      cluesUsed,
      current.solved,
      wrongAttempts,
      current.stars,
      false
    );

    const updatedCases = {
      ...state.cases,
      [caseId]: {
        ...current,
        solved: true,
        stars: Math.max(current.stars, rewards.stars),
        coinsEarned: current.coinsEarned + rewards.coins,
        xpEarned: current.xpEarned + rewards.xp,
        clearedViaSolution: false,
      },
    };
    const nextXp = state.xp + rewards.xp;
    const nextUnlockedId = getNextUnlockedCaseId(
      caseId,
      {
        xp: nextXp,
        cases: updatedCases,
      },
      allCases
    );

    setState((prev) => ({
      ...prev,
      coins: prev.coins + rewards.coins,
      xp: nextXp,
      activeCaseId: nextUnlockedId,
      cases: updatedCases,
    }));

    if (rewards.coins > 0) {
      triggerCoinFly(0.5, 0.56, 8);
    }

    // Optional post-case interstitial (strictly Stage 3+ & 4-minute cooldown, never blocks gameplay)
    triggerPostCaseInterstitialIfEligible(caseId, { simulateFailure: simulateAdFailure }).catch(
      () => {}
    );

    return {
      stars: rewards.stars,
      coins: rewards.coins,
      xp: rewards.xp,
      nextCaseId: nextUnlockedId !== caseId ? nextUnlockedId : null,
      questionsUsed: current.questionsUsed,
      cluesUsed,
      wrongAttempts,
      isReplay: rewards.isReplay,
      improvedStars: rewards.improvedStars,
      clearedViaSolution: false,
    };
  };

  /**
   * Clears a case «via solution» (1 star, 25 xp, 0 coins) for `cost` coins, computed from `s` (the latest state).
   * Used by the coin instant-solve (cost = tier price) and, since 1.3.3, by the 3-rewarded-ads skip (cost 0).
   */
  const clearCaseViaSolution = (
    caseId: number,
    costOverride: number | null,
    s: PlayerState
  ): { ok: true; summary: CaseSolveSummary } | { ok: false; message: string } => {
    const caseObj = allCases.find((c) => c.id === caseId) ?? allCases[0];
    const tier = caseObj.tier ?? getAssignedDifficultyTier(caseObj.id);
    const cost = costOverride ?? getInstantSolveCost(tier);

    // Strictly Coins ONLY — never consumes Free Clue Vouchers
    if (s.coins < cost) {
      return {
        ok: false,
        message: 'سکه کافی نداری؛ از گردونه شانس یا ویدیوی جایزه‌دار سکه بگیر',
      };
    }

    const current = s.cases[caseId] ?? createInitialCaseProgress(caseId);
    const wrongAttempts = current.wrongAttempts ?? 0;
    const cluesUsed = current.unlockedClues.length;

    const rewards = calculateCaseRewards(
      caseObj,
      current.questionsUsed,
      cluesUsed,
      current.solved,
      wrongAttempts,
      current.stars,
      true
    );

    const updatedCases = {
      ...s.cases,
      [caseId]: {
        ...current,
        solved: true,
        stars: Math.max(current.stars, rewards.stars),
        coinsEarned: current.coinsEarned + rewards.coins,
        xpEarned: current.xpEarned + rewards.xp,
        clearedViaSolution: true,
      },
    };
    const nextXp = s.xp + rewards.xp;
    const nextUnlockedId = getNextUnlockedCaseId(
      caseId,
      {
        xp: nextXp,
        cases: updatedCases,
      },
      allCases
    );

    if (cost > 0) noteSpend(cost, 'solve');
    setState((prev) => ({
      ...prev,
      coins: Math.max(0, prev.coins - cost) + rewards.coins,
      xp: nextXp,
      activeCaseId: nextUnlockedId,
      cases: updatedCases,
    }));

    triggerPostCaseInterstitialIfEligible(caseId, { simulateFailure: simulateAdFailure }).catch(
      () => {}
    );

    return {
      ok: true,
      summary: {
        stars: rewards.stars,
        coins: rewards.coins,
        xp: rewards.xp,
        nextCaseId: nextUnlockedId !== caseId ? nextUnlockedId : null,
        questionsUsed: current.questionsUsed,
        cluesUsed,
        wrongAttempts,
        isReplay: rewards.isReplay,
        improvedStars: rewards.improvedStars,
        clearedViaSolution: true,
      },
    };
  };

  const handleInstantSolveCase = (caseId: number) => clearCaseViaSolution(caseId, null, state);

  /* 1.3.3: skip a case by watching 3 rewarded ads (server-counted when signed in; see logic/caseSkip.ts) */
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const skipBookRef = useRef<SkipBook>(parseSkipBook(safeLocalGet(SKIP_BOOK_KEY)));
  const [skipBook, setSkipBookState] = useState<SkipBook>(skipBookRef.current);
  const writeSkipBook = (b: SkipBook) => {
    skipBookRef.current = b;
    setSkipBookState(b);
    try {
      window.localStorage.setItem(SKIP_BOOK_KEY, JSON.stringify(b));
    } catch {
      // storage full: keep it for this session
    }
  };
  const skipBusyRef = useRef(false);
  const handleSkipCaseWithAds = async (caseId: number): Promise<SkipCaseResult> => {
    if (skipBusyRef.current) return { status: 'busy' };
    skipBusyRef.current = true;
    try {
      const signedIn = Boolean(accountSession);
      let ads = watchedFor(skipBookRef.current, caseId);
      if (ads.length < SKIP_ADS_REQUIRED) {
        if (signedIn) {
          const left = await adRemainingToday(SKIP_AD_PLACEMENT);
          if (left === 0) return { status: 'error', message: SKIP_FA.limit, watched: ads.length };
        }
        const nonce = `sk${randomId()}`;
        const outcome = await requestRewardedAd(SKIP_AD_PLACEMENT, { simulateFailure: simulateAdFailure });
        if (outcome.action !== 'completed_native') {
          return { status: 'error', message: outcome.errorMessage ?? SKIP_FA.adFailed, watched: ads.length };
        }
        // stored before the report: a watched video is never lost to a crash or a dropped connection
        writeSkipBook(addWatched(skipBookRef.current, caseId, { n: nonce, s: 0 }));
        if (signedIn) {
          const report = await reportAdReward(SKIP_AD_PLACEMENT, 0, nonce).catch(() => 'offline' as const);
          if (report === 'denied') {
            writeSkipBook(markServerCounted(skipBookRef.current, caseId, nonce, false));
            return { status: 'error', message: SKIP_FA.limit, watched: watchedFor(skipBookRef.current, caseId).length };
          }
          if (report === 'allowed') writeSkipBook(markServerCounted(skipBookRef.current, caseId, nonce, true));
        }
        ads = watchedFor(skipBookRef.current, caseId);
        if (ads.length < SKIP_ADS_REQUIRED) return { status: 'progress', watched: ads.length };
      }
      if (skipDecision(ads, signedIn) === 'server') {
        const answer = await skipCaseOnServer(caseId, ads.map((a) => a.n));
        if (answer === 'refused') {
          writeSkipBook(clearCase(skipBookRef.current, caseId));
          return { status: 'error', message: SKIP_FA.refused, watched: 0 };
        }
      }
      const res = clearCaseViaSolution(caseId, 0, latestStateRef.current);
      if (!res.ok) return { status: 'error', message: res.message, watched: ads.length };
      writeSkipBook(clearCase(skipBookRef.current, caseId));
      return { status: 'done', summary: res.summary };
    } catch {
      return { status: 'error', message: SKIP_FA.adFailed, watched: watchedFor(skipBookRef.current, caseId).length };
    } finally {
      skipBusyRef.current = false;
    }
  };

  const handleReplayCase = (caseId: number) => {
    setState((prev) => {
      const existing = prev.cases[caseId];
      return {
        ...prev,
        cases: {
          ...prev.cases,
          [caseId]: {
            ...createInitialCaseProgress(caseId),
            solved: existing?.solved ?? false,
            stars: existing?.stars ?? 0,
            coinsEarned: existing?.coinsEarned ?? 0,
            xpEarned: existing?.xpEarned ?? 0,
            wrongAttempts: 0,
            clearedViaSolution: false,
            // bought targeted hints stay bought on replay (never charged twice)
            boughtHints: existing?.boughtHints,
          },
        },
      };
    });
  };

  const handleBuyHint = (caseId: number, hintId: string): boolean => {
    const caseObj = allCases.find((c) => c.id === caseId);
    if (!caseObj) return false;
    const check = applyHintPurchase(state, caseObj, hintId);
    if (!check.ok) return check.reason === 'already_bought';
    noteSpend(check.charged, 'hint');
    setState((prev) => {
      const res = applyHintPurchase(prev, caseObj, hintId);
      return res.ok ? res.state : prev;
    });
    return true;
  };

  const handleRecoverHeartsWithCoins = (): boolean => {
    if (state.coins < HEART_RECOVERY_COIN_COST) return false;
    noteSpend(HEART_RECOVERY_COIN_COST, 'focus');
    setState((prev) => ({
      ...prev,
      coins: prev.coins - HEART_RECOVERY_COIN_COST,
      hearts: prev.maxHearts,
    }));
    showToastMessage('تمام ۵ لامپ تمرکز با سکه شارژ شد!');
    return true;
  };

  /* ==================== CREATOR TEST PANEL & UPDATE MODAL ACTIONS ==================== */

  const handleToggleSeasonTwoSimulation = () => {
    const { nextStore, unlocked } = toggleSimulatedSeasonTwoUpdate(downloadedContent);
    setDownloadedContent(nextStore);
    if (unlocked) {
      setSelectedSeason('s2');
      showToastMessage('فصل ۲ «عمارت متروکه» با ۳ پرونده جدید باز شد!');
    } else {
      setSelectedSeason('s1');
      if (openCaseId && openCaseId >= 100) {
        setOpenCaseId(null);
      }
      showToastMessage('فصل ۲ دوباره به حالت قفل «به زودی...» بازگشت.');
    }
  };

  const handleUpdateModalPrimary = () => {
    if (!updateModal) return;
    const isCompletedVariant = updateModal.variant === 'completed';
    if (!updateModal.isPreview) {
      markUpdateVersionSeen();
    }
    setUpdateModal(null);

    if (isCompletedVariant) {
      const firstSeasonTwo = allCases.find((c) => c.season === 2 && !state.cases[c.id]?.solved);
      if (firstSeasonTwo) {
        setSelectedSeason('s2');
        setState((prev) => ({ ...prev, activeCaseId: firstSeasonTwo.id }));
        setOpenCaseId(firstSeasonTwo.id);
        return;
      }
      handleSelectTab('stages');
      if (downloadedContent.seasonTwoUnlocked) {
        setSelectedSeason('s2');
      }
    } else {
      // Midway variant: immediately continue player's current unfinished active case
      const target =
        allCases.find((c) => c.id === state.activeCaseId && !state.cases[c.id]?.solved) ??
        allCases.find((c) => !state.cases[c.id]?.solved) ??
        allCases[0];
      if (target) {
        setOpenCaseId(target.id);
      }
    }
  };

  const handleUpdateModalSecondary = () => {
    if (!updateModal) return;
    const isMidway = updateModal.variant === 'midway';
    if (!updateModal.isPreview) {
      markUpdateVersionSeen();
    }
    setUpdateModal(null);

    if (isMidway) {
      handleSelectTab('stages');
      if (downloadedContent.seasonTwoUnlocked) {
        setSelectedSeason('s2');
      }
    }
  };

  const openCaseItem =
    openCaseId != null ? allCases.find((c) => c.id === openCaseId) ?? null : null;
  // leaving a case re-arms its entry curtain for the next open (same case included)
  if (openCaseId == null && caseCurtainDoneFor !== null) setCaseCurtainDoneFor(null);

  return (
    <MotionPreferenceProvider reduceMotion={deviceSettings.reduceMotion}>
    <div
      onPointerDown={handleFirstInteraction}
      className="min-h-[100dvh] w-full bg-[#060911] flex items-center justify-center sm:py-4"
    >
      {/* Centered 9:16 Vertical Mobile Game Frame */}
      <main
        ref={mainFrameRef}
        className="relative w-full sm:w-[412px] h-[100dvh] sm:h-[min(860px,calc(100dvh-2rem))] sapphire-backdrop sm:rounded-[34px] sm:border sm:border-[#263450] overflow-hidden flex flex-col shadow-[0_28px_88px_rgba(0,0,0,0.85)]"
        aria-label="زاویه پنهان: با هوش مصنوعی"
      >
        <AnimatePresence mode="wait">
          {showIntro ? (
            <motion.div
              key="intro"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, scale: 1.03 }}
              transition={{ duration: 0.28 }}
              className="flex-1 flex flex-col overflow-hidden"
            >
              <IntroScreen
                onComplete={() => {
                  setShowIntro(false);
                  let reduce = deviceSettings.reduceMotion;
                  try {
                    reduce = reduce || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
                  } catch {
                    // ignore
                  }
                  if (shouldPlayHorrorIntro(reduce)) setHorrorIntro(true);
                }}
              />
            </motion.div>
          ) : openCaseItem ? (
            <motion.div
              key={`case-${openCaseItem.id}`}
              initial={{ opacity: 0, y: 24, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.98 }}
              transition={{ type: 'spring', stiffness: 360, damping: 32 }}
              className="relative flex-1 flex flex-col overflow-hidden"
            >
              {caseCurtainDoneFor !== openCaseItem.id && (
                <EntryCurtain
                  testId="case-entry-curtain"
                  label="پرونده باز می‌شود…"
                  onDone={() => setCaseCurtainDoneFor(openCaseItem.id)}
                />
              )}
              <ActiveCaseScreen
                caseItem={openCaseItem}
                allCases={allCases}
                seasonTwoTitle={downloadedContent.seasonTwoTitle}
                progress={state.cases[openCaseItem.id] ?? createInitialCaseProgress(openCaseItem.id)}
                state={state}
                onBack={() => setOpenCaseId(null)}
                onGoToShop={() => {
                  setOpenCaseId(null);
                  handleSelectTab('shop');
                }}
                onRecordQuestion={handleRecordQuestion}
                onUnlockClue={handleUnlockClue}
                onBuyHint={handleBuyHint}
                onRecordWrongVerdict={handleRecordWrongVerdict}
                onSolveCase={handleSolveCase}
                onInstantSolveCase={handleInstantSolveCase}
                onSkipCaseWithAds={handleSkipCaseWithAds}
                skipAdsWatched={watchedFor(skipBook, openCaseItem.id).length}
                onShowInsufficientCoinsToast={(msg) =>
                  showToastMessage(msg, {
                    label: 'فروشگاه',
                    onClick: () => {
                      setToast(null);
                      setOpenCaseId(null);
                      handleSelectTab('shop');
                    },
                  })
                }
                onRecoverHeartsWithCoins={handleRecoverHeartsWithCoins}
                onRecoverHeartsWithVideo={() => handleRequestRewardedAd('heart_refill')}
                onOpenNextCase={(nextId) => setOpenCaseId(nextId)}
                onReplayCase={handleReplayCase}
              />
            </motion.div>
          ) : (
            <motion.div
              key="main-tabs-shell"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="relative flex-1 flex flex-col overflow-hidden"
            >
              {/* PERSISTENT 64px TOP HUD */}
              <TopHud
                state={state}
                coinImpactKey={coinImpactKey}
                onOpenProfileModal={() => setProfileModalOpen(true)}
                onGoToShop={() => handleSelectTab('shop')}
                onTapFocusPill={() => {
                  if (state.hearts < state.maxHearts) {
                    handleRequestRewardedAd('heart_refill');
                  } else {
                    setProfileModalOpen(true);
                  }
                }}
                inboxSlot={<InboxBell unread={inboxUnread} onOpen={openInbox} />}
              />

              {/* Notification preview (compact, auto-hides) + full inbox panel */}
              <InboxPreview
                item={inboxOpen ? null : inboxPreview}
                onOpen={openInbox}
                onDismiss={dismissInboxPreview}
              />
              <InboxPanel
                open={inboxOpen}
                items={inboxState.items}
                unread={inboxUnread}
                onClose={closeInbox}
                onMarkAllRead={markAllInboxRead}
                onItemTap={handleInboxItemTap}
              />

              {/* SMOOTH DIRECTIONAL SLIDE TAB TRANSITION */}
              <AnimatePresence mode="wait" custom={tabDirection}>
                <motion.div
                  key={activeTab}
                  custom={tabDirection}
                  initial={{ opacity: 0, x: tabDirection * -32 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: tabDirection * 24 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 34 }}
                  className="flex-1 flex flex-col overflow-hidden"
                >
                  {activeTab === 'home' && (
                    <HomeTab
                      state={state}
                      allCases={allCases}
                      seasonTwoTitle={downloadedContent.seasonTwoTitle}
                      isAccountLinked={Boolean(accountSession)}
                      onOpenCase={(id) => {
                        setState((prev) => ({ ...prev, activeCaseId: id }));
                        setOpenCaseId(id);
                      }}
                      onOpenGameRoom={() => {
                        setSocialTab('room');
                        setSocialOpen(true);
                      }}
                      onOpenStory={() => setStoryOpen(true)}
                      onOpenChallenges={() => setChallengesOpen(true)}
                      challengesLabel={
                        challengeSummary && challengeSummary.total > 0
                          ? challengeSummary.open > 0
                            ? `${toPersianDigits(challengeSummary.open)} چالش باز`
                            : 'همه چالش‌ها انجام شد'
                          : 'روزانه، هفتگی و ویژه'
                      }
                      storyLabel={
                        storyStats.done >= storyStats.total
                          ? 'داستان کامل شد!'
                          : `${toPersianDigits(storyStats.done)} از ${toPersianDigits(storyStats.total)} فصل`
                      }
                      onGoToStages={(season) => {
                        if (season) setSelectedSeason(season);
                        handleSelectTab('stages');
                      }}
                      onOpenDailyStreakModal={() => setDailyStreakModalOpen(true)}
                      onClaimDailyChest={handleClaimDailyChest}
                      onOpenDoubleChestVideo={() => handleRequestRewardedAd('double_chest')}
                      onOpenLuckyWheel={() => setLuckyWheelOpen(true)}
                      onOpenAccountModal={() => setAccountModalMode('register')}
                      onDismissCloudPrompt={() =>
                        setState((prev) => ({ ...prev, cloudPromptDismissed: true }))
                      }
                    />
                  )}

                  {activeTab === 'stages' && (
                    <StagesTab
                      state={state}
                      allCases={allCases}
                      seasonTwoUnlocked={downloadedContent.seasonTwoUnlocked}
                      seasonTwoTitle={downloadedContent.seasonTwoTitle}
                      selectedSeason={selectedSeason}
                      onSelectSeason={setSelectedSeason}
                      onOpenCase={(id) => {
                        setState((prev) => ({ ...prev, activeCaseId: id }));
                        setOpenCaseId(id);
                      }}
                      onNotifySeasonTwo={handleNotifySeasonTwo}
                    />
                  )}

                  {activeTab === 'settings' && (
                    <SettingsTab
                      audio={state.audio}
                      device={deviceSettings}
                      accountSession={accountSession}
                      appVersion={appVersion}
                      onChangeAudio={(audio: AudioSettings) => setState((prev) => ({ ...prev, audio }))}
                      onChangeDevice={updateDeviceSettings}
                      onOpenAccount={() => setAccountModalMode('register')}
                      onOpenProfile={() => setProfileModalOpen(true)}
                      onEditProfile={() => setProfileEditOpen(true)}
                      onOpenTutorial={() => setTutorialOpen(true)}
                    />
                  )}

                  {activeTab === 'shop' && (
                    <ShopTab
                      state={state}
                      adLoadingPlacement={adLoadingPlacement}
                      purchasingBundleKey={purchasingBundleKey}
                      purchaseVerifying={purchaseVerifying}
                      pendingSkus={pendingSkus}
                      onStartRewardVideo={(kind) => handleRequestRewardedAd(kind)}
                      inviteCode={accountSession?.inviteCode ?? ''}
                      onRedeemReferralCode={handleRedeemReferralCode}
                      onSimulateInviteShare={handleSimulateInviteShare}
                      onOpenLuckyWheel={() => setLuckyWheelOpen(true)}
                      onPurchaseGear={handlePurchaseGear}
                      onPurchaseCoinBundle={handlePurchaseCoinBundle}
                      rewardsSlot={
                        <RewardsCard
                          signedIn={Boolean(accountSession)}
                          telegram={rewardConfig.telegram}
                          telegramClaimed={telegramClaimed}
                          onSignIn={() => setAccountModalMode('register')}
                          onRedeemGiftCode={handleRedeemGiftCode}
                          onJoinChannel={handleJoinTelegramChannel}
                          onClaimChannelReward={handleClaimTelegramReward}
                        />
                      }
                    />
                  )}
                </motion.div>
              </AnimatePresence>

              {/* Bottom hint: save the game from Settings for +100 coins */}
              {activeTab === 'home' && !accountSession && !state.accountLinkBonusClaimed && (
                <SaveRewardHintBanner onOpenSettings={() => handleSelectTab('settings')} />
              )}

              {/* SIGNATURE FLOATING ASYMMETRIC GAME DOCK */}
              <BottomNav activeTab={activeTab} onSelectTab={handleSelectTab} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* 1.3.3 part 3 (D): horror intro cut over the already-mounted game (skippable, once per launch) */}
        {horrorIntro && <HorrorIntro onDone={() => setHorrorIntro(false)} />}

        {/* Global Overlays */}
        {dailyStreakModalOpen && (
          <DailyStreakModal
            state={state}
            onClaimDailyChest={handleClaimDailyChest}
            onOpenDoubleChestVideo={() => handleRequestRewardedAd('double_chest')}
            onClose={() => setDailyStreakModalOpen(false)}
          />
        )}

        {luckyWheelOpen && (
          <LuckyWheelModal
            state={state}
            adLoading={adLoadingPlacement === 'rewarded_wheel_bonus_spin'}
            videoSpinTriggerKey={videoSpinTriggerKey}
            onSpinStart={handleWheelSpinStart}
            onSpinComplete={handleWheelSpinComplete}
            onRequestVideoBonusSpin={() => handleRequestRewardedAd('wheel_bonus')}
            onClose={() => setLuckyWheelOpen(false)}
          />
        )}

        {tutorialOpen && (
          <TutorialModal
            onClose={() => {
              setTutorialOpen(false);
              setState((prev) => ({ ...prev, tutorialSeen: true }));
            }}
          />
        )}

        {profileModalOpen && (
          <ProfileSettingsModal
            state={state}
            allCases={allCases}
            contentVersion={downloadedContent.version}
            seasonTwoUnlocked={downloadedContent.seasonTwoUnlocked}
            segmentSnapshot={segmentSnapshot}
            adStatusLabel={getAdBridgeStatusLabelFa()}
            myketBillingStatusLabel={getMyketBillingStatusLabelFa(simulateMyketPurchase)}
            simulateAdFailure={simulateAdFailure}
            simulateMyketPurchase={simulateMyketPurchase}
            accountSession={accountSession}
            cloudSyncing={cloudSyncing}
            onOpenAccountModal={(mode = 'register') => setAccountModalMode(mode)}
            onSyncCloudNow={handleSyncCloudNow}
            onLogoutAccount={handleLogoutAccount}
            onToggleSimulateAdFailure={() => setSimulateAdFailure((v) => !v)}
            onToggleSimulateMyketPurchase={() => setSimulateMyketPurchase((v) => !v)}
            onPreviewModalA={() =>
              setUpdateModal({
                variant: 'completed',
                seasonOrStageName: downloadedContent.seasonTwoTitle,
                addedCount: 3,
                activeCaseLabel: segmentSnapshot.activeCaseTitle,
                isPreview: true,
              })
            }
            onPreviewModalB={() =>
              setUpdateModal({
                variant: 'midway',
                seasonOrStageName: downloadedContent.seasonTwoTitle,
                addedCount: 3,
                activeCaseLabel: segmentSnapshot.activeCaseTitle,
                isPreview: true,
              })
            }
            onToggleSeasonTwoSimulation={handleToggleSeasonTwoSimulation}
            onChangeAiMode={(mode: AiMode) =>
              setState((prev) => ({ ...prev, aiMode: mode }))
            }
            onChangeAudio={(audio: AudioSettings) =>
              setState((prev) => ({ ...prev, audio }))
            }
            onOpenTutorial={() => setTutorialOpen(true)}
            onOpenSettings={() => {
              setProfileModalOpen(false);
              handleSelectTab('settings');
            }}
            onResetProgress={() => {
              const fresh = createInitialPlayerState();
              setState(fresh);
              setOpenCaseId(null);
              handleSelectTab('home');
              showToastMessage('تمام پیشرفت پرونده‌ها به حالت اولیه بازنشانی شد.');
            }}
            onEditProfile={() => setProfileEditOpen(true)}
            playerNo={accountSession ? playerNo : null}
            onClose={() => setProfileModalOpen(false)}
          />
        )}

        {profileEditOpen && (
          <ProfileEditModal
            signedIn={Boolean(accountSession)}
            coins={state.coins}
            onPrepareRename={prepareRename}
            onLocalCharge={chargeLocalRename}
            onSaved={(msg) => showToastMessage(msg)}
            onClose={() => setProfileEditOpen(false)}
          />
        )}

        {/* 1.3.3 first-launch onboarding: Gmail or guest, then ONLY the compact name + avatar box */}
        {!showIntro && onboardingStep === 'choose' && !accountModalMode && (
          <OnboardingModal onGuest={() => setOnboardingStep('profile')} />
        )}
        {!showIntro && onboardingStep === 'profile' && !profileEditOpen && (
          <ProfileEditModal
            variant="onboarding"
            signedIn={Boolean(accountSession)}
            coins={state.coins}
            onPrepareRename={prepareRename}
            onLocalCharge={chargeLocalRename}
            onSaved={(msg) => showToastMessage(msg)}
            onClose={() => setOnboardingStep(null)}
          />
        )}

        {accountModalMode && (
          <AccountModal
            state={state}
            initialMode={accountModalMode}
            onClose={() => setAccountModalMode(null)}
          />
        )}

        {storyOpen && (
          <StoryModal
            state={state}
            allCases={allCases}
            onOpenCase={(id) => {
              setStoryOpen(false);
              setState((prev) => ({ ...prev, activeCaseId: id }));
              setOpenCaseId(id);
            }}
            onClose={() => setStoryOpen(false)}
          />
        )}

        {challengesOpen && (
          <ChallengesModal
            state={state}
            allCases={allCases}
            signedIn={Boolean(accountSession)}
            onSignIn={() => {
              setChallengesOpen(false);
              setAccountModalMode('register');
            }}
            onReward={handleChallengeReward}
            onClose={() => {
              setChallengesOpen(false);
              setChallengeSummary(readChallengeSummary());
            }}
          />
        )}

        {socialOpen && (
          <SocialModal
            state={state}
            allCases={allCases}
            signedIn={Boolean(accountSession)}
            onSignIn={() => {
              setSocialOpen(false);
              setAccountModalMode('register');
            }}
            onCoopSolved={handleCoopSolved}
            initialTab={socialTab}
            onClose={() => setSocialOpen(false)}
          />
        )}

        {updateModal && (
          <UpdateAnnouncementModal
            config={updateModal}
            onPrimaryAction={handleUpdateModalPrimary}
            onSecondaryAction={handleUpdateModalSecondary}
          />
        )}

        {videoOverlay && (
          <RewardVideoOverlay
            config={videoOverlay}
            onComplete={handleCompleteRewardVideo}
            onCancel={handleCancelRewardVideo}
          />
        )}

        {celebration && (
          <CelebrationModal
            config={celebration}
            onClaimAndClose={() => {
              const shouldFly = Boolean(celebration.flyCoinsOnClaim);
              setCelebration(null);
              if (shouldFly) {
                triggerCoinFly(0.5, 0.52, 8);
              }
            }}
          />
        )}

        {/* Coin Fly Celebration Overlay */}
        <CoinFlyOverlay
          bursts={coinBursts}
          containerRef={mainFrameRef}
          onBurstImpact={handleBurstImpact}
          onBurstDone={handleBurstDone}
        />

        {/* Soft Rounded Tactile Toast Pill (supports optional quick action button) */}
        <AnimatePresence>
          {toast && (
            <motion.div
              initial={{ opacity: 0, y: -18, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -14, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 420, damping: 28 }}
              role="status"
              data-testid="global-toast"
              className={`absolute top-[72px] left-4 right-4 z-[60] rounded-[18px] bg-[#1D273D] border border-[#F59E0B]/70 px-4 py-3 text-xs font-extrabold leading-[1.7] text-[#F8FAFC] shadow-[0_12px_28px_rgba(3,6,14,0.85)] break-words ${
                toast.action
                  ? 'flex items-center justify-between gap-2.5 text-right pointer-events-auto'
                  : 'text-center pointer-events-none'
              }`}
            >
              <span className="flex-1 min-w-0">{toast.message}</span>
              {toast.action && (
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    toast.action?.onClick();
                  }}
                  className="btn-3d btn-3d-amber h-[34px] px-3.5 rounded-[11px] text-[11px] font-black shrink-0 cursor-pointer whitespace-nowrap"
                >
                  {toast.action.label}
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Server-controlled update gate (docs/force-update.md): hard = blocking, soft = once per version */}
        <AnimatePresence>
          {updateGate.variant && updateGate.config && (
            <ForceUpdateModal
              key={`gate-${updateGate.variant}`}
              variant={updateGate.variant}
              config={updateGate.config}
              currentVersionName={appVersion}
              onUpdate={updateGate.openStore}
              onDismiss={updateGate.variant === 'soft' ? updateGate.dismissSoft : undefined}
            />
          )}
        </AnimatePresence>
      </main>
    </div>
    </MotionPreferenceProvider>
  );
}
