import React from 'react';
import {
  ShoppingCart,
  Package,
  Receipt,
  BarChart3,
  Gem,
  Store,
  Lock,
  Sun,
  Moon,
  WifiOff,
  ShieldCheck,
  UserCheck,
  User,
  Cloud,
  CloudOff,
  RefreshCw,
} from 'lucide-react';
import type { LicenseStatus, StoreRole, TabId, ThemeMode, UserProfile } from '../types/pos';
import type { CloudSyncStatus } from '../utils/cloudSync';
import { daysUntil, getPlanLabel } from '../utils/posMath';

interface HeaderProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  role: StoreRole;
  currentUser: UserProfile | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenRoleModal: () => void;
  license: LicenseStatus;
  cloudStatus: CloudSyncStatus;
  cloudConnected: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onSelectTab,
  role,
  currentUser,
  theme,
  onToggleTheme,
  onOpenRoleModal,
  license,
  cloudStatus,
  cloudConnected,
}) => {
  const remainingDays = daysUntil(license.expiresAt);
  const licenseBadgeText =
    license.status === 'active'
      ? license.plan === 'lifetime'
        ? 'مفعّل: مدى الحياة'
        : `مفعّل: ${getPlanLabel(license.plan).split(' ')[0]}${remainingDays !== null ? ` (${remainingDays} يوم)` : ''}`
      : license.status === 'expired'
      ? 'الترخيص منتهي'
      : license.status === 'revoked'
      ? 'الترخيص ملغي'
      : 'نسخة تجريبية';

  const licenseTone =
    license.status === 'active'
      ? { bg: 'var(--success-soft)', color: 'var(--success)', border: 'var(--success)' }
      : license.status === 'expired' || license.status === 'revoked'
      ? { bg: 'var(--danger-soft)', color: 'var(--danger)', border: 'var(--danger)' }
      : { bg: 'var(--warning-soft)', color: 'var(--warning)', border: 'var(--warning)' };

  const tabs: Array<{ id: TabId; label: string; icon: React.ReactNode; locked?: boolean }> = [
    { id: 'pos', label: 'الكاشير', icon: <ShoppingCart className="w-4 h-4" /> },
    { id: 'inventory', label: 'المخزون والديون', icon: <Package className="w-4 h-4" /> },
    { id: 'receipt', label: 'قوالب الفاتورة', icon: <Receipt className="w-4 h-4" /> },
    {
      id: 'reports',
      label: 'الأرباح والورديات',
      icon: <BarChart3 className="w-4 h-4" />,
      locked: role !== 'owner',
    },
    { id: 'plans', label: 'الباقات والتفعيل', icon: <Gem className="w-4 h-4" /> },
  ];

  return (
    <header
      className="no-print sticky top-0 z-40 border-b backdrop-blur-md"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--bg-surface) 94%, transparent)',
        borderColor: 'var(--border-color)',
      }}
    >
      <div className="max-w-[1600px] mx-auto px-4 lg:px-6">
        {/* Top Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
          {/* Start (Right in RTL): Brand Logo + Title + v2.4 + 3 Badges */}
          <div className="flex flex-wrap items-center gap-3">
            <div
              aria-label="شعار مملكة الغذاء POS"
              className="btn-accent relative flex h-11 w-11 items-center justify-center rounded-xl shrink-0 shadow-sm"
            >
              <Store className="w-5 h-5" />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-extrabold tracking-tight leading-none">
                  مملكة الغذاء <span style={{ color: 'var(--accent)' }}>POS</span>
                </h1>
                <span
                  className="rounded-md px-2 py-0.5 text-[11px] font-extrabold border tabular-nums"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)',
                  }}
                >
                  v2.4
                </span>
              </div>

              {/* 3 Status Badges */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                <span
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 border"
                  style={
                    cloudConnected && cloudStatus === 'synced'
                      ? {
                          backgroundColor: 'var(--success-soft)',
                          color: 'var(--success)',
                          borderColor: 'color-mix(in srgb, var(--success) 35%, transparent)',
                        }
                      : cloudConnected && cloudStatus === 'syncing'
                      ? {
                          backgroundColor: 'var(--accent-soft)',
                          color: 'var(--accent)',
                          borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)',
                        }
                      : {
                          backgroundColor: 'var(--bg-input)',
                          color: 'var(--text-secondary)',
                          borderColor: 'var(--border-color)',
                        }
                  }
                >
                  {cloudConnected ? (
                    cloudStatus === 'syncing' ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <Cloud className="w-3 h-3" />
                    )
                  ) : (
                    <WifiOff className="w-3 h-3" />
                  )}
                  {cloudConnected
                    ? cloudStatus === 'syncing'
                      ? 'جارٍ الحفظ سحابياً'
                      : cloudStatus === 'offline'
                      ? 'أوفلاين (محلي)'
                      : 'سحابة متصلة'
                    : 'أوفلاين'}
                </span>
                <span
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 border"
                  style={{
                    backgroundColor: licenseTone.bg,
                    color: licenseTone.color,
                    borderColor: `color-mix(in srgb, ${licenseTone.border} 35%, transparent)`,
                  }}
                >
                  <ShieldCheck className="w-3 h-3" />
                  {licenseBadgeText}
                </span>
                <span
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 border"
                  style={
                    role === 'owner'
                      ? {
                          backgroundColor: 'var(--accent-soft)',
                          color: 'var(--accent)',
                          borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)',
                        }
                      : {
                          backgroundColor: 'var(--bg-input)',
                          color: 'var(--text-secondary)',
                          borderColor: 'var(--border-color)',
                        }
                  }
                >
                  {role === 'owner' ? <UserCheck className="w-3 h-3" /> : <User className="w-3 h-3" />}
                  {currentUser
                    ? `${currentUser.displayName} (${role === 'owner' ? 'مالك' : 'كاشير'})`
                    : role === 'owner'
                    ? 'دور: مالك المحل'
                    : 'دور: كاشير'}
                </span>
              </div>
            </div>
          </div>

          {/* End (Left in RTL): Cloud Button + Account Button + Theme Toggle */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenRoleModal}
              title={cloudConnected ? 'المزامنة السحابية متصلة' : 'ربط السحابة لحفظ المنتجات'}
              className="btn-surface inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold cursor-pointer"
            >
              {cloudConnected ? (
                <Cloud
                  className="w-4 h-4"
                  style={{
                    color: cloudStatus === 'synced' ? 'var(--success)' : 'var(--accent)',
                  }}
                />
              ) : (
                <CloudOff className="w-4 h-4" style={{ color: 'var(--text-secondary)' }} />
              )}
              <span className="hidden md:inline">
                {cloudConnected ? 'السحابة' : 'حفظ سحابي'}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenRoleModal}
              className="btn-surface inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-bold cursor-pointer"
            >
              {currentUser ? (
                <UserCheck className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              ) : (
                <Lock className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              )}
              <span className="hidden sm:inline">
                {currentUser ? 'حسابي' : 'تسجيل الدخول / حساب جديد'}
              </span>
              <span className="sm:hidden">{currentUser ? 'حسابي' : 'دخول'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن'}
              className="btn-surface inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-bold cursor-pointer"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                  <span>فاتح</span>
                </>
              ) : (
                <>
                  <Moon className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                  <span>داكن</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Navigation Tabs Bar */}
        <nav
          aria-label="التنقل الرئيسي"
          className="flex items-center gap-1.5 overflow-x-auto pb-2.5 pt-1 border-t"
          style={{ borderColor: 'var(--border-color)' }}
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`inline-flex items-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2 text-sm font-bold cursor-pointer transition-all shrink-0 ${
                  isActive ? 'btn-accent shadow-sm' : 'border border-transparent hover:bg-[var(--bg-surface-hover)]'
                }`}
                style={
                  isActive
                    ? undefined
                    : {
                        color: 'var(--text-secondary)',
                      }
                }
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.locked && (
                  <Lock className="w-3.5 h-3.5 opacity-70" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
};
