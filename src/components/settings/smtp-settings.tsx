'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Eye, EyeOff, Loader2, Mail, Send, CheckCircle2, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent } from '@/components/ui/card';
import { SettingsPanelHead } from './settings-panel-head';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';
import type { SafeSmtpConfig } from '@/lib/email/types';

export function SmtpSettings() {
  const { accountRole } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const [hasStoredPassword, setHasStoredPassword] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Form State
  const [isEnabled, setIsEnabled] = useState(false);
  const [host, setHost] = useState('');
  const [port, setPort] = useState(587);
  const [secure, setSecure] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fromName, setFromName] = useState('Seivio AI Assistant');
  const [fromEmail, setFromEmail] = useState('');
  const [toEmail, setToEmail] = useState('');
  const [idleTimeoutMinutes, setIdleTimeoutMinutes] = useState(15);

  const fetchConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/settings/smtp');
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Failed to load SMTP settings');
        return;
      }
      if (data.configured && data.config) {
        const c: SafeSmtpConfig = data.config;
        setIsEnabled(c.isEnabled ?? false);
        setHost(c.host ?? '');
        setPort(c.port ?? 587);
        setSecure(c.secure ?? false);
        setUsername(c.username ?? '');
        setFromName(c.fromName ?? 'Seivio AI Assistant');
        setFromEmail(c.fromEmail ?? '');
        setToEmail(c.toEmail ?? '');
        setIdleTimeoutMinutes(c.idleTimeoutMinutes ?? 15);
        setHasStoredPassword(c.hasPassword ?? false);
      }
    } catch (err) {
      console.error('Failed to load SMTP config:', err);
      toast.error('Failed to load SMTP configuration');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchConfig();
  }, [fetchConfig]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!host.trim()) {
      toast.error('SMTP Host is required');
      return;
    }
    if (!fromEmail.trim() || !fromEmail.includes('@')) {
      toast.error('A valid From Email is required');
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        host: host.trim(),
        port: Number(port) || 587,
        secure: Boolean(secure),
        username: username.trim() || null,
        fromName: fromName.trim() || null,
        fromEmail: fromEmail.trim(),
        toEmail: toEmail.trim() || null,
        isEnabled: Boolean(isEnabled),
        idleTimeoutMinutes: Number(idleTimeoutMinutes) || 15,
      };

      if (password) {
        payload.password = password;
      }

      const res = await fetch('/api/settings/smtp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Failed to save SMTP settings');
        return;
      }

      toast.success('SMTP settings saved successfully');
      setPassword('');
      setHasStoredPassword(true);
    } catch (err) {
      console.error('Save error:', err);
      toast.error('Error saving SMTP settings');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!host.trim()) {
      toast.error('Enter SMTP host before testing');
      return;
    }
    if (!fromEmail.trim()) {
      toast.error('Enter From email before testing');
      return;
    }

    setTesting(true);
    try {
      const res = await fetch('/api/settings/smtp/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host,
          port,
          secure,
          username,
          password: password || undefined,
          fromName,
          fromEmail,
          toEmail: toEmail || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error || 'SMTP test failed');
        return;
      }

      toast.success(data.message || 'SMTP connection successful!');
    } catch (err) {
      console.error('Test error:', err);
      toast.error('Failed to run SMTP test');
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SettingsPanelHead
        title="Email Notifications (SMTP)"
        description="Configure SMTP credentials to automatically email AI conversation summaries (requirements, questions, preferences, decisions, and outcomes) to the shop owner."
      />

      <form onSubmit={handleSave} className="space-y-6">
        {/* Enable / Disable Card */}
        <Card className="border border-border/70 shadow-sm">
          <CardContent className="p-6">
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label htmlFor="smtp-enabled" className="text-base font-semibold text-foreground">
                  Automatic AI Email Summaries
                </Label>
                <p className="text-sm text-muted-foreground">
                  When enabled, finishes of customer conversations with the AI agent will generate and email a structured briefing to the shop owner.
                </p>
              </div>
              <Switch
                id="smtp-enabled"
                checked={isEnabled}
                onCheckedChange={setIsEnabled}
                disabled={!canEdit}
              />
            </div>
          </CardContent>
        </Card>

        {/* Server Details Card */}
        <Card className="border border-border/70 shadow-sm">
          <CardContent className="p-6 space-y-4">
            <h3 className="text-sm font-semibold tracking-wide text-foreground uppercase">
              SMTP Server Settings
            </h3>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="smtp-host">SMTP Host</Label>
                <Input
                  id="smtp-host"
                  placeholder="e.g. smtp.gmail.com or smtp.hostinger.com"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  disabled={!canEdit}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="smtp-port">Port</Label>
                <Input
                  id="smtp-port"
                  type="number"
                  placeholder="587"
                  value={port}
                  onChange={(e) => {
                    const p = Number(e.target.value);
                    setPort(p);
                    if (p === 465) setSecure(true);
                    else if (p === 587) setSecure(false);
                  }}
                  disabled={!canEdit}
                  required
                />
              </div>
            </div>

            <div className="flex items-center space-x-2 pt-1">
              <input
                type="checkbox"
                id="smtp-secure"
                className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
                checked={secure}
                onChange={(e) => setSecure(e.target.checked)}
                disabled={!canEdit}
              />
              <Label htmlFor="smtp-secure" className="text-sm font-normal cursor-pointer">
                Use SSL/TLS (Check this if using port 465; leave unchecked for port 587 STARTTLS)
              </Label>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 pt-2">
              <div className="space-y-1.5">
                <Label htmlFor="smtp-user">SMTP Username</Label>
                <Input
                  id="smtp-user"
                  placeholder="username@domain.com"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  disabled={!canEdit}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="smtp-pass">SMTP Password / App Password</Label>
                <div className="relative">
                  <Input
                    id="smtp-pass"
                    type={showPassword ? 'text' : 'password'}
                    placeholder={hasStoredPassword ? '•••••••• (stored encrypted)' : 'Enter password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={!canEdit}
                  />
                  <button
                    type="button"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {hasStoredPassword && (
                  <p className="text-xs text-muted-foreground">
                    Password is saved and encrypted with AES-256-GCM. Leave blank to keep existing password.
                  </p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Sender & Recipient Details Card */}
        <Card className="border border-border/70 shadow-sm">
          <CardContent className="p-6 space-y-4">
            <h3 className="text-sm font-semibold tracking-wide text-foreground uppercase">
              Email Addresses &amp; Timing
            </h3>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="from-name">Sender Display Name</Label>
                <Input
                  id="from-name"
                  placeholder="e.g. My Shop AI Assistant"
                  value={fromName}
                  onChange={(e) => setFromName(e.target.value)}
                  disabled={!canEdit}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="from-email">Sender Email (From)</Label>
                <Input
                  id="from-email"
                  type="email"
                  placeholder="notifications@myshop.com"
                  value={fromEmail}
                  onChange={(e) => setFromEmail(e.target.value)}
                  disabled={!canEdit}
                  required
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 pt-2">
              <div className="space-y-1.5">
                <Label htmlFor="to-email">Shop Owner Recipient Email (To)</Label>
                <Input
                  id="to-email"
                  type="email"
                  placeholder="Defaults to workspace owner profile email"
                  value={toEmail}
                  onChange={(e) => setToEmail(e.target.value)}
                  disabled={!canEdit}
                />
                <p className="text-xs text-muted-foreground">
                  Where conversation summaries will be sent. If left blank, defaults to the account owner&apos;s email.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="idle-timeout">Inactivity Timeout (Minutes)</Label>
                <Input
                  id="idle-timeout"
                  type="number"
                  min="1"
                  max="1440"
                  value={idleTimeoutMinutes}
                  onChange={(e) => setIdleTimeoutMinutes(Number(e.target.value))}
                  disabled={!canEdit}
                />
                <p className="text-xs text-muted-foreground">
                  How many quiet minutes after the last AI message before a conversation is considered finished (default: 15).
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Actions Bar */}
        {canEdit && (
          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleTest}
              disabled={testing || saving}
              className="gap-2"
            >
              {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Test Connection &amp; Send Test Email
            </Button>

            <Button type="submit" disabled={saving || testing} className="gap-2">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Save SMTP Settings
            </Button>
          </div>
        )}
      </form>
    </div>
  );
}
