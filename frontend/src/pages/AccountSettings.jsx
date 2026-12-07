import React, { useEffect, useState, useCallback } from 'react';
import {
  User,
  KeyRound,
  ShieldCheck,
  Eye,
  EyeOff,
  Save,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import api from '../api';
import {
  PageHeader,
  StatusBanner,
  EmptyState,
  SkeletonPanel,
  ConfirmDialog,
} from '../components/UiPrimitives';

const AccountSettings = ({ onProfileUpdated }) => {
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState(null);
  const [profileForm, setProfileForm] = useState({
    full_name: '',
    username: '',
    current_password: '',
  });
  const [profileBanner, setProfileBanner] = useState(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [pwForm, setPwForm] = useState({
    current_password: '',
    new_password: '',
    confirm_password: '',
  });
  const [showPw, setShowPw] = useState({
    profileCurrent: false,
    current: false,
    next: false,
    confirm: false,
    newAdmin: false,
  });
  const [pwBanner, setPwBanner] = useState(null);
  const [savingPw, setSavingPw] = useState(false);

  const [admins, setAdmins] = useState([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminBanner, setAdminBanner] = useState(null);
  const [showAddAdmin, setShowAddAdmin] = useState(false);
  const [newAdmin, setNewAdmin] = useState({ full_name: '', username: '', password: '' });
  const [addingAdmin, setAddingAdmin] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const loadAccountData = useCallback(async () => {
    setLoading(true);
    try {
      const meRes = await api.get('/auth/me');
      const me = meRes.data;
      setProfile(me);
      setProfileForm({
        full_name: me.full_name || '',
        username: me.username || '',
        current_password: '',
      });

      if (me.role === 'admin') {
        setAdminLoading(true);
        try {
          const usersRes = await api.get('/auth/users');
          setAdmins((usersRes.data || []).filter((u) => u.role === 'admin'));
        } catch {
          setAdmins([]);
        } finally {
          setAdminLoading(false);
        }
      }
    } catch (err) {
      setProfileBanner({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to load account profile.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAccountData();
  }, [loadAccountData]);

  const usernameChanged = Boolean(
    profile && profileForm.username.trim() && profileForm.username.trim() !== profile.username
  );

  const handleProfileSubmit = async (e) => {
    e.preventDefault();
    setProfileBanner(null);

    if (usernameChanged && !profileForm.current_password) {
      setProfileBanner({
        type: 'error',
        message: 'Enter your current password to confirm changing your username.',
      });
      return;
    }

    setSavingProfile(true);
    try {
      const payload = {
        full_name: profileForm.full_name.trim(),
        username: profileForm.username.trim(),
      };
      if (usernameChanged) {
        payload.current_password = profileForm.current_password;
      }

      const res = await api.put('/auth/me', payload);
      const { access_token, role, username, full_name, school_pseudocode } = res.data;

      if (access_token) localStorage.setItem('token', access_token);
      if (role) localStorage.setItem('role', role);
      if (full_name) localStorage.setItem('full_name', full_name);
      else localStorage.removeItem('full_name');
      if (school_pseudocode) localStorage.setItem('school_pseudocode', school_pseudocode);
      else localStorage.removeItem('school_pseudocode');

      setProfile((prev) => ({
        ...prev,
        username,
        full_name,
      }));
      setProfileForm({
        full_name: full_name || '',
        username: username || '',
        current_password: '',
      });
      onProfileUpdated?.({ role, school: school_pseudocode, fullName: full_name, username });
      setProfileBanner({
        type: 'success',
        message: 'Account profile & sign-in username updated without interrupting your session.',
      });

      if (role === 'admin') {
        const usersRes = await api.get('/auth/users').catch(() => null);
        if (usersRes?.data) {
          setAdmins(usersRes.data.filter((u) => u.role === 'admin'));
        }
      }
    } catch (err) {
      setProfileBanner({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to update profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setPwBanner(null);

    if (pwForm.new_password.length < 6) {
      setPwBanner({ type: 'error', message: 'New password must be at least 6 characters long.' });
      return;
    }
    if (pwForm.new_password !== pwForm.confirm_password) {
      setPwBanner({ type: 'error', message: 'New password and confirmation do not match.' });
      return;
    }

    setSavingPw(true);
    try {
      await api.post('/auth/change-password', {
        current_password: pwForm.current_password,
        new_password: pwForm.new_password,
      });
      setPwForm({ current_password: '', new_password: '', confirm_password: '' });
      setPwBanner({
        type: 'success',
        message: 'Password updated successfully. Use your new password next time you sign in.',
      });
    } catch (err) {
      setPwBanner({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to change password.',
      });
    } finally {
      setSavingPw(false);
    }
  };

  const handleCreateAdmin = async (e) => {
    e.preventDefault();
    setAdminBanner(null);
    setAddingAdmin(true);
    try {
      await api.post('/auth/register', {
        full_name: newAdmin.full_name.trim(),
        username: newAdmin.username.trim(),
        password: newAdmin.password,
        role: 'admin',
      });
      setNewAdmin({ full_name: '', username: '', password: '' });
      setShowAddAdmin(false);
      setAdminBanner({ type: 'success', message: 'Administrator account added.' });
      const usersRes = await api.get('/auth/users');
      setAdmins((usersRes.data || []).filter((u) => u.role === 'admin'));
    } catch (err) {
      setAdminBanner({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to add administrator account.',
      });
    } finally {
      setAddingAdmin(false);
    }
  };

  const confirmDeleteAdmin = async () => {
    if (!deleteTarget) return;
    setDeletingId(deleteTarget.id);
    try {
      await api.delete(`/auth/users/${deleteTarget.id}`);
      setAdminBanner({ type: 'success', message: `Removed administrator @${deleteTarget.username}.` });
      setDeleteTarget(null);
      const usersRes = await api.get('/auth/users');
      setAdmins((usersRes.data || []).filter((u) => u.role === 'admin'));
    } catch (err) {
      setAdminBanner({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to delete administrator.',
      });
      setDeleteTarget(null);
    } finally {
      setDeletingId(null);
    }
  };

  if (loading) {
    return (
      <div className="animate-fade-in">
        <PageHeader
          eyebrow="Identity & Access Control"
          title="Account & Security"
          subtitle="Manage your portal username, password, and administrator access directly in-app."
        />
        <div className="split-grid-balanced">
          <SkeletonPanel height={280} />
          <SkeletonPanel height={280} />
        </div>
      </div>
    );
  }

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="Identity & Access Control"
        title="Account & Security"
        subtitle="Update your username, display name, password, and administrator credentials directly inside ShikshaGuard."
        actions={
          profile && (
            <span className="badge badge-info" style={{ textTransform: 'capitalize' }}>
              <ShieldCheck size={13} /> {profile.role}
              {profile.school_pseudocode ? ` • UDISE ${profile.school_pseudocode}` : ''}
            </span>
          )
        }
      />

      <div className="split-grid-balanced" style={{ marginBottom: '1.5rem' }}>
        {/* Profile & Username */}
        <div className="section-card">
          <div className="section-header">
            <div className="section-header-title">
              <User size={18} color="var(--accent-blue)" />
              <h2>Profile &amp; Sign-In Username</h2>
            </div>
          </div>

          {profileBanner && (
            <StatusBanner
              type={profileBanner.type}
              message={profileBanner.message}
              onDismiss={() => setProfileBanner(null)}
            />
          )}

          <form onSubmit={handleProfileSubmit}>
            <div className="input-group">
              <label className="input-label" htmlFor="acc-full-name">Display Name</label>
              <input
                id="acc-full-name"
                type="text"
                className="input-field"
                value={profileForm.full_name}
                onChange={(e) => setProfileForm((prev) => ({ ...prev, full_name: e.target.value }))}
                placeholder="System Administrator"
              />
            </div>

            <div className="input-group">
              <label className="input-label" htmlFor="acc-username">Username</label>
              <input
                id="acc-username"
                type="text"
                className="input-field"
                minLength={3}
                required
                value={profileForm.username}
                onChange={(e) => setProfileForm((prev) => ({ ...prev, username: e.target.value }))}
                placeholder="Enter username"
              />
              <p className="field-hint">
                Changing your username requires confirming your current password below.
              </p>
            </div>

            {usernameChanged && (
              <div className="input-group animate-fade-in">
                <label className="input-label" htmlFor="acc-profile-current-pw">
                  Current Password (Required to rename username)
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="acc-profile-current-pw"
                    type={showPw.profileCurrent ? 'text' : 'password'}
                    className="input-field"
                    style={{ paddingRight: '2.5rem' }}
                    required
                    value={profileForm.current_password}
                    onChange={(e) => setProfileForm((prev) => ({ ...prev, current_password: e.target.value }))}
                    placeholder="Confirm current password"
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowPw((prev) => ({ ...prev, profileCurrent: !prev.profileCurrent }))}
                    aria-label={showPw.profileCurrent ? 'Hide password' : 'Show password'}
                  >
                    {showPw.profileCurrent ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
            )}

            <button type="submit" className="btn btn-primary" disabled={savingProfile}>
              <Save size={15} />
              {savingProfile ? 'Saving Changes...' : 'Save Profile'}
            </button>
          </form>
        </div>

        {/* Change Password */}
        <div className="section-card">
          <div className="section-header">
            <div className="section-header-title">
              <KeyRound size={18} color="var(--accent-purple)" />
              <h2>Change Password</h2>
            </div>
          </div>

          {pwBanner && (
            <StatusBanner
              type={pwBanner.type}
              message={pwBanner.message}
              onDismiss={() => setPwBanner(null)}
            />
          )}

          <form onSubmit={handlePasswordSubmit}>
            <div className="input-group">
              <label className="input-label" htmlFor="pw-current">Current Password</label>
              <div style={{ position: 'relative' }}>
                <input
                  id="pw-current"
                  type={showPw.current ? 'text' : 'password'}
                  className="input-field"
                  style={{ paddingRight: '2.5rem' }}
                  required
                  value={pwForm.current_password}
                  onChange={(e) => setPwForm((prev) => ({ ...prev, current_password: e.target.value }))}
                  placeholder="Enter current password"
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPw((prev) => ({ ...prev, current: !prev.current }))}
                  aria-label={showPw.current ? 'Hide password' : 'Show password'}
                >
                  {showPw.current ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div className="input-group">
              <label className="input-label" htmlFor="pw-new">New Password</label>
              <div style={{ position: 'relative' }}>
                <input
                  id="pw-new"
                  type={showPw.next ? 'text' : 'password'}
                  className="input-field"
                  style={{ paddingRight: '2.5rem' }}
                  minLength={6}
                  required
                  value={pwForm.new_password}
                  onChange={(e) => setPwForm((prev) => ({ ...prev, new_password: e.target.value }))}
                  placeholder="Minimum 6 characters"
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPw((prev) => ({ ...prev, next: !prev.next }))}
                  aria-label={showPw.next ? 'Hide password' : 'Show password'}
                >
                  {showPw.next ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div className="input-group">
              <label className="input-label" htmlFor="pw-confirm">Confirm New Password</label>
              <div style={{ position: 'relative' }}>
                <input
                  id="pw-confirm"
                  type={showPw.confirm ? 'text' : 'password'}
                  className="input-field"
                  style={{ paddingRight: '2.5rem' }}
                  minLength={6}
                  required
                  value={pwForm.confirm_password}
                  onChange={(e) => setPwForm((prev) => ({ ...prev, confirm_password: e.target.value }))}
                  placeholder="Re-enter new password"
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPw((prev) => ({ ...prev, confirm: !prev.confirm }))}
                  aria-label={showPw.confirm ? 'Hide password' : 'Show password'}
                >
                  {showPw.confirm ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button type="submit" className="btn btn-primary" disabled={savingPw}>
              <KeyRound size={15} />
              {savingPw ? 'Updating Password...' : 'Update Password'}
            </button>
          </form>
        </div>
      </div>

      {/* Administrator Accounts (Admin Only) */}
      {profile?.role === 'admin' && (
        <div className="section-card">
          <div className="section-header">
            <div className="section-header-title">
              <ShieldCheck size={18} color="var(--status-approved)" />
              <h2>Administrator Accounts</h2>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setShowAddAdmin((prev) => !prev)}
            >
              {showAddAdmin ? <X size={14} /> : <Plus size={14} />}
              {showAddAdmin ? 'Close' : 'Add Administrator'}
            </button>
          </div>

          {adminBanner && (
            <StatusBanner
              type={adminBanner.type}
              message={adminBanner.message}
              onDismiss={() => setAdminBanner(null)}
            />
          )}

          {showAddAdmin && (
            <form
              onSubmit={handleCreateAdmin}
              className="spec-section animate-fade-in"
              style={{ marginBottom: '1.25rem' }}
            >
              <h3 className="spec-section-title">Create Co-Administrator</h3>
              <div className="kpi-grid kpi-grid-3" style={{ marginBottom: '1rem' }}>
                <div>
                  <label className="input-label" htmlFor="new-adm-name">Full Name</label>
                  <input
                    id="new-adm-name"
                    type="text"
                    className="input-field"
                    required
                    value={newAdmin.full_name}
                    onChange={(e) => setNewAdmin((prev) => ({ ...prev, full_name: e.target.value }))}
                    placeholder="District Nodal Officer"
                  />
                </div>
                <div>
                  <label className="input-label" htmlFor="new-adm-user">Username</label>
                  <input
                    id="new-adm-user"
                    type="text"
                    className="input-field"
                    minLength={3}
                    required
                    value={newAdmin.username}
                    onChange={(e) => setNewAdmin((prev) => ({ ...prev, username: e.target.value }))}
                    placeholder="nodal_admin"
                  />
                </div>
                <div>
                  <label className="input-label" htmlFor="new-adm-pw">Password</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="new-adm-pw"
                      type={showPw.newAdmin ? 'text' : 'password'}
                      className="input-field"
                      style={{ paddingRight: '2.5rem' }}
                      minLength={6}
                      required
                      value={newAdmin.password}
                      onChange={(e) => setNewAdmin((prev) => ({ ...prev, password: e.target.value }))}
                      placeholder="Minimum 6 chars"
                    />
                    <button
                      type="button"
                      className="password-toggle"
                      onClick={() => setShowPw((prev) => ({ ...prev, newAdmin: !prev.newAdmin }))}
                      aria-label={showPw.newAdmin ? 'Hide password' : 'Show password'}
                    >
                      {showPw.newAdmin ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
                <button type="button" className="btn btn-sm" onClick={() => setShowAddAdmin(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={addingAdmin}>
                  {addingAdmin ? 'Creating...' : 'Create Admin'}
                </button>
              </div>
            </form>
          )}

          {adminLoading ? (
            <SkeletonPanel height={140} />
          ) : admins.length === 0 ? (
            <EmptyState
              icon={<ShieldCheck size={22} />}
              title="No Administrators Listed"
              description="Active administrator accounts appear here."
            />
          ) : (
            <div className="data-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Administrator</th>
                    <th>Username</th>
                    <th>Status</th>
                    <th>Last Login</th>
                    <th style={{ textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {admins.map((adm) => {
                    const isSelf = adm.id === profile.id;
                    return (
                      <tr key={adm.id}>
                        <td style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                          {adm.full_name || 'Administrator'}{' '}
                          {isSelf && <span className="badge badge-info" style={{ marginLeft: '6px' }}>You</span>}
                        </td>
                        <td className="tabular">@{adm.username}</td>
                        <td>
                          <span className={`badge ${adm.is_active ? 'badge-success' : 'badge-neutral'}`}>
                            {adm.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="tabular">
                          {adm.last_login ? new Date(adm.last_login).toLocaleString() : 'Never'}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {!isSelf ? (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => setDeleteTarget(adm)}
                              disabled={deletingId === adm.id}
                            >
                              <Trash2 size={13} />
                              {deletingId === adm.id ? 'Removing...' : 'Remove'}
                            </button>
                          ) : (
                            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Current Session</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove Administrator Account?"
        description={
          deleteTarget
            ? `Remove administrator "@${deleteTarget.username}" (${deleteTarget.full_name || 'Admin'})? They will lose portal access immediately.`
            : ''
        }
        confirmLabel="Remove Admin"
        tone="danger"
        loading={Boolean(deleteTarget && deletingId === deleteTarget.id)}
        onConfirm={confirmDeleteAdmin}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};

export default AccountSettings;
