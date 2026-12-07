import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Plus,
  Search,
  Edit2,
  Trash2,
  X,
  Eye,
  EyeOff,
  Save,
  User,
  Users,
} from 'lucide-react';
import api from '../api';
import {
  PageHeader,
  StatusBanner,
  EmptyState,
  SkeletonCards,
  ConfirmDialog,
} from '../components/UiPrimitives';

const PrincipalManagement = () => {
  const [principals, setPrincipals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchUdise, setSearchUdise] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedSchool, setSelectedSchool] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [status, setStatus] = useState({ type: null, message: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [filter, setFilter] = useState('all');
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const searchTimerRef = useRef(null);
  const searchSeqRef = useRef(0);

  const [formData, setFormData] = useState({
    full_name: '',
    username: '',
    school_pseudocode: '',
    password: '',
  });

  const [schoolData, setSchoolData] = useState({
    school_level: 'primary',
    total_students: 0,
    total_tch: 1,
    classrooms_total: 1,
  });

  const fetchPrincipals = useCallback(async () => {
    try {
      setLoading(true);
      const response = await api.get('/auth/users');
      const principalsOnly = (response.data || []).filter((u) => u.role === 'principal');
      setPrincipals(principalsOnly);
    } catch (err) {
      setStatus({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to fetch principals. Please ensure you are logged in as admin.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPrincipals();
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, [fetchPrincipals]);

  useEffect(() => {
    if (!selectedSchool) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting) {
        setSelectedSchool(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedSchool, submitting]);

  const handleSearch = (e) => {
    const udise = e.target.value;
    setSearchUdise(udise);
    setStatus({ type: null, message: '' });

    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    const seq = ++searchSeqRef.current;

    if (!udise.trim()) {
      fetchPrincipals();
      return;
    }

    searchTimerRef.current = setTimeout(async () => {
      try {
        const response = await api.get(`/auth/users/udise/${encodeURIComponent(udise.trim())}`);
        if (seq !== searchSeqRef.current) return;
        setPrincipals([response.data]);
        setStatus({ type: null, message: '' });
      } catch (err) {
        if (seq !== searchSeqRef.current) return;
        if (err.response?.status === 404) {
          setPrincipals([]);
          setStatus({
            type: 'warning',
            message: `No principal found with UDISE: ${udise.trim()}`,
          });
        } else {
          setStatus({
            type: 'error',
            message: err.response?.data?.detail || 'Failed to search principals.',
          });
        }
      }
    }, 300);
  };

  const handleEditSchool = async (principal) => {
    try {
      const response = await api.get(`/auth/schools/${encodeURIComponent(principal.school_pseudocode)}`);
      const d = response.data;
      setSchoolData({
        school_level: d.school_level || 'primary',
        total_students: d.total_students ?? 0,
        total_tch: d.total_tch ?? 1,
        classrooms_total: d.classrooms_total ?? 1,
      });
      setSelectedSchool(principal);
    } catch (err) {
      setStatus({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to load school details.',
      });
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  const handleSchoolChange = (e) => {
    const { name, value } = e.target;
    setSchoolData((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  const handleAddPrincipal = async (e) => {
    e.preventDefault();

    if (!formData.full_name || !formData.username || !formData.school_pseudocode || !formData.password) {
      setStatus({ type: 'error', message: 'All fields are required.' });
      return;
    }

    setSubmitting(true);
    try {
      await api.post('/auth/register', {
        full_name: formData.full_name.trim(),
        username: formData.username.trim(),
        school_pseudocode: formData.school_pseudocode.trim(),
        password: formData.password,
        role: 'principal',
      });

      setStatus({ type: 'success', message: 'Principal account created successfully.' });
      setFormData({ full_name: '', username: '', school_pseudocode: '', password: '' });
      setShowAddForm(false);
      await fetchPrincipals();
    } catch (err) {
      setStatus({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to add principal.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateSchool = async (e) => {
    e.preventDefault();
    if (!selectedSchool) return;

    setSubmitting(true);
    try {
      await api.put(`/auth/schools/${encodeURIComponent(selectedSchool.school_pseudocode)}`, {
        school_level: schoolData.school_level || 'primary',
        total_students: Math.max(0, Number(schoolData.total_students) || 0),
        total_tch: Math.max(1, Number(schoolData.total_tch) || 1),
        classrooms_total: Math.max(1, Number(schoolData.classrooms_total) || 1),
      });

      setStatus({ type: 'success', message: 'School baseline details updated successfully.' });
      setSelectedSchool(null);
      await fetchPrincipals();
    } catch (err) {
      setStatus({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to update school.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDeletePrincipal = async () => {
    if (!deleteTarget) return;
    const userId = deleteTarget.id;
    setDeletingId(userId);
    try {
      await api.delete(`/auth/users/${userId}`);
      setStatus({ type: 'success', message: `Principal "${deleteTarget.full_name}" deleted.` });
      setDeleteTarget(null);
      await fetchPrincipals();
    } catch (err) {
      setStatus({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to delete principal.',
      });
      setDeleteTarget(null);
    } finally {
      setDeletingId(null);
    }
  };

  const counts = {
    all: principals.length,
    active: principals.filter((p) => p.is_active).length,
    inactive: principals.filter((p) => !p.is_active).length,
  };

  const filteredPrincipals = principals.filter((p) => {
    if (filter === 'active') return p.is_active;
    if (filter === 'inactive') return !p.is_active;
    return true;
  });

  return (
    <div className="animate-fade-in">
      <PageHeader
        eyebrow="Access & School Registry"
        title="Principal Management"
        subtitle="Manage school principal credentials and update linked UDISE+ institutional baselines."
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setShowAddForm((prev) => !prev)}
          >
            <Plus size={16} />
            {showAddForm ? 'Close Form' : 'Add Principal'}
          </button>
        }
      />

      {status.message && (
        <StatusBanner
          type={status.type || 'info'}
          message={status.message}
          onDismiss={() => setStatus({ type: null, message: '' })}
        />
      )}

      <div className="filter-bar">
        <div className="search-input-wrap">
          <Search className="search-input-icon" size={16} />
          <input
            type="text"
            className="input-field search-input-field tabular"
            placeholder="Search principal by UDISE ID..."
            value={searchUdise}
            onChange={handleSearch}
            aria-label="Search principal by UDISE ID"
          />
        </div>

        <div className="segmented-tabs" role="tablist" aria-label="Filter principals by status">
          {['all', 'active', 'inactive'].map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              className={`segmented-tab ${filter === f ? 'active' : ''}`}
              onClick={() => setFilter(f)}
              style={{ textTransform: 'capitalize' }}
            >
              <span>{f}</span>
              <span className="segmented-count tabular">{counts[f]}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Add Principal Form */}
      {showAddForm && (
        <div className="section-card animate-fade-in" style={{ marginBottom: '1.5rem' }}>
          <div className="section-header">
            <div className="section-header-title">
              <Plus size={18} color="var(--accent-blue)" />
              <h2>Add New Principal</h2>
            </div>
            <button
              type="button"
              className="icon-button"
              style={{ width: '32px', height: '32px' }}
              onClick={() => setShowAddForm(false)}
              aria-label="Close add principal form"
            >
              <X size={16} />
            </button>
          </div>

          <form onSubmit={handleAddPrincipal}>
            <div className="split-grid-balanced" style={{ gap: '1rem', marginBottom: '1.25rem' }}>
              <div>
                <label className="input-label" htmlFor="add-full-name">Full Name *</label>
                <input
                  id="add-full-name"
                  type="text"
                  name="full_name"
                  className="input-field"
                  value={formData.full_name}
                  onChange={handleChange}
                  placeholder="Enter full name"
                  required
                />
              </div>

              <div>
                <label className="input-label" htmlFor="add-udise">UDISE ID *</label>
                <input
                  id="add-udise"
                  type="text"
                  name="school_pseudocode"
                  className="input-field tabular"
                  value={formData.school_pseudocode}
                  onChange={handleChange}
                  placeholder="e.g., 1003076"
                  pattern="[0-9]+"
                  title="UDISE must be numeric"
                  required
                />
              </div>

              <div>
                <label className="input-label" htmlFor="add-username">Username *</label>
                <input
                  id="add-username"
                  type="text"
                  name="username"
                  className="input-field"
                  value={formData.username}
                  onChange={handleChange}
                  placeholder="Enter username"
                  minLength={3}
                  required
                />
              </div>

              <div>
                <label className="input-label" htmlFor="add-password">Password *</label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="add-password"
                    type={showPassword ? 'text' : 'password'}
                    name="password"
                    className="input-field"
                    style={{ paddingRight: '2.5rem' }}
                    value={formData.password}
                    onChange={handleChange}
                    placeholder="Minimum 6 characters"
                    minLength={6}
                    required
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem' }}>
              <button type="button" className="btn" onClick={() => setShowAddForm(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? 'Creating...' : 'Create Principal'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Principals List */}
      {loading ? (
        <SkeletonCards count={3} />
      ) : filteredPrincipals.length === 0 ? (
        <EmptyState
          icon={<Users size={24} />}
          title="No Principals Found"
          description={
            searchUdise
              ? `No principal account matches UDISE "${searchUdise}".`
              : 'No principal accounts are currently registered under this filter.'
          }
          action={
            !showAddForm && (
              <button type="button" className="btn btn-primary" onClick={() => setShowAddForm(true)}>
                <Plus size={16} /> Add Principal
              </button>
            )
          }
        />
      ) : (
        <div style={{ display: 'grid', gap: '1rem' }}>
          {filteredPrincipals.map((principal) => (
            <div key={principal.id} className="section-card" style={{ padding: '1.35rem 1.5rem' }}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '1.25rem',
                }}
              >
                <div style={{ flex: '1 1 380px', minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.9rem', marginBottom: '1rem' }}>
                    <div className="kpi-icon-box" style={{ width: '40px', height: '40px' }}>
                      <User size={19} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>{principal.full_name}</h3>
                      <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>@{principal.username}</div>
                    </div>
                  </div>

                  <div className="kpi-grid kpi-grid-3" style={{ marginBottom: 0, gap: '0.85rem' }}>
                    <div>
                      <div className="kpi-label" style={{ marginBottom: '0.2rem' }}>UDISE ID</div>
                      <div className="tabular" style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-primary)' }}>
                        {principal.school_pseudocode}
                      </div>
                    </div>

                    <div>
                      <div className="kpi-label" style={{ marginBottom: '0.25rem' }}>Account Status</div>
                      <span className={`badge ${principal.is_active ? 'badge-success' : 'badge-neutral'}`}>
                        {principal.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </div>

                    <div>
                      <div className="kpi-label" style={{ marginBottom: '0.2rem' }}>Joined</div>
                      <div className="tabular" style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                        {principal.created_at ? new Date(principal.created_at).toLocaleDateString() : 'N/A'}
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handleEditSchool(principal)}
                  >
                    <Edit2 size={14} />
                    Edit School
                  </button>

                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => setDeleteTarget(principal)}
                    disabled={deletingId === principal.id}
                  >
                    <Trash2 size={14} />
                    {deletingId === principal.id ? 'Deleting...' : 'Delete'}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* School Edit Modal */}
      {selectedSchool && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-school-title"
          onClick={() => !submitting && setSelectedSchool(null)}
        >
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 id="edit-school-title">Edit School Details</h2>
              <button
                type="button"
                className="icon-button"
                style={{ width: '32px', height: '32px' }}
                onClick={() => setSelectedSchool(null)}
                disabled={submitting}
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>

            <div
              className="rule-check-item severity-info"
              style={{ marginBottom: '1.25rem', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
            >
              <div>
                <strong>Principal:</strong> {selectedSchool.full_name}
              </div>
              <div className="tabular">
                <strong>UDISE:</strong> {selectedSchool.school_pseudocode}
              </div>
            </div>

            <form onSubmit={handleUpdateSchool}>
              <div style={{ display: 'grid', gap: '1rem' }}>
                <div>
                  <label className="input-label" htmlFor="edit-level">School Level</label>
                  <select
                    id="edit-level"
                    name="school_level"
                    className="input-field"
                    value={schoolData.school_level || 'primary'}
                    onChange={handleSchoolChange}
                  >
                    <option value="primary">Primary</option>
                    <option value="upper_primary">Upper Primary</option>
                    <option value="secondary">Secondary</option>
                    <option value="composite">Composite</option>
                  </select>
                </div>

                <div>
                  <label className="input-label" htmlFor="edit-students">Total Students</label>
                  <input
                    id="edit-students"
                    type="number"
                    name="total_students"
                    className="input-field tabular"
                    min="0"
                    value={schoolData.total_students}
                    onChange={handleSchoolChange}
                  />
                </div>

                <div>
                  <label className="input-label" htmlFor="edit-teachers">Total Teachers</label>
                  <input
                    id="edit-teachers"
                    type="number"
                    name="total_tch"
                    className="input-field tabular"
                    min="1"
                    value={schoolData.total_tch}
                    onChange={handleSchoolChange}
                  />
                </div>

                <div>
                  <label className="input-label" htmlFor="edit-classrooms">Total Classrooms</label>
                  <input
                    id="edit-classrooms"
                    type="number"
                    name="classrooms_total"
                    className="input-field tabular"
                    min="1"
                    value={schoolData.classrooms_total}
                    onChange={handleSchoolChange}
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setSelectedSchool(null)}
                  disabled={submitting}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  <Save size={15} />
                  {submitting ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Principal Account?"
        description={
          deleteTarget
            ? `Are you sure you want to remove "${deleteTarget.full_name}" (@${deleteTarget.username}, UDISE ${deleteTarget.school_pseudocode})? They will lose portal access immediately.`
            : ''
        }
        confirmLabel="Delete Principal"
        tone="danger"
        loading={Boolean(deleteTarget && deletingId === deleteTarget.id)}
        onConfirm={confirmDeletePrincipal}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};

export default PrincipalManagement;
