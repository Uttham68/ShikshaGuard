import React, { useState } from 'react';
import {
    Search,
    Building,
    AlertTriangle,
    CheckCircle,
    ShieldAlert,
    Zap,
    BookOpen,
    Activity,
    Crosshair,
    Users,
} from 'lucide-react';
import api from '../api';
import { PageHeader, StatusBanner, EmptyState, SkeletonPanel } from '../components/UiPrimitives';

const FACTOR_MAX = {
    ptr_component: 40,
    infra_component: 20,
    funding_component: 20,
    overcrowding: 15,
    anomaly_component: 15,
    compliance_penalty: 15,
    missing_girls_toilet: 15,
    missing_boys_toilet: 10,
    missing_handwash: 5,
    missing_ramp: 5,
    electricity_missing: 40,
    internet_missing: 15,
    classroom_condition: 20,
    structural_urgency: 25,
};

function formatMetricValue(key, val) {
    if (val === null || val === undefined || val === '') return '—';
    if (typeof val === 'boolean') return val ? 'Yes' : 'No';
    if (key === 'eligible_grant_norm') return `₹${Number(val).toLocaleString()}`;
    if (key === 'funding_ratio') return `${Number(val).toFixed(2)}×`;
    if (typeof val === 'number') {
        return Number.isInteger(val) ? val.toLocaleString() : val.toFixed(1);
    }
    return String(val);
}

const SchoolProfile = () => {
    const [query, setQuery] = useState('');
    const [schoolData, setSchoolData] = useState(null);
    const [riskData, setRiskData] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    const runProfileLookup = async (rawQuery) => {
        const trimmed = rawQuery.trim();
        if (!trimmed) return;

        setLoading(true);
        setError(null);

        try {
            const schoolRes = await api.get(`/school/${encodeURIComponent(trimmed)}`);
            const s = schoolRes.data;
            setSchoolData(s);

            const riskRes = await api.post('/risk-score', {
                school_pseudocode: s.pseudocode,
                total_students: s.total_students ?? 0,
                total_tch: Math.max(s.total_tch || 1, 1),
                classrooms_total: Math.max(s.classrooms_total || 1, 1),
                school_level: s.school_level || 'primary',
                has_girls_toilet: s.has_girls_toilet ?? 0,
                has_ramp: s.has_ramp ?? 0,
                has_electricity: s.has_electricity ?? 0,
                has_handwash: s.has_handwash ?? 0,
                has_boundary_wall: s.has_boundary_wall ?? 0,
                infrastructure_gap: s.infrastructure_gap ?? 0,
            });
            setRiskData(riskRes.data);
        } catch (err) {
            setError(err.response?.data?.detail || 'Institution profile not found locally or in remote DB.');
            setSchoolData(null);
            setRiskData(null);
        } finally {
            setLoading(false);
        }
    };

    const handleSearch = (e) => {
        e.preventDefault();
        runProfileLookup(query);
    };

    const getDetectedFlags = (metrics) => {
        if (!metrics) return [];
        const flags = [];
        if (typeof metrics.ptr === 'number' && typeof metrics.ptr_threshold === 'number' && metrics.ptr > metrics.ptr_threshold) {
            flags.push(`Pupil-Teacher Ratio (${metrics.ptr.toFixed(1)}) exceeds norm (${metrics.ptr_threshold})`);
        }
        if (typeof metrics.students_per_classroom === 'number' && metrics.students_per_classroom > 40) {
            flags.push(`Classroom density (${metrics.students_per_classroom.toFixed(1)} students/room) exceeds recommended max (40)`);
        }
        if (typeof metrics.infrastructure_gap === 'number' && metrics.infrastructure_gap > 0) {
            flags.push(`${metrics.infrastructure_gap} mandatory infrastructure item(s) missing`);
        }
        if (typeof metrics.funding_ratio === 'number' && metrics.funding_ratio > 1.2) {
            flags.push(`Funding ratio (${metrics.funding_ratio.toFixed(2)}×) exceeds baseline ceiling`);
        }
        return flags;
    };

    const detectedFlags = getDetectedFlags(riskData?.key_metrics);
    const riskScore = Number(riskData?.risk_score ?? 0);
    const urgencyScore = Number(riskData?.urgency_score ?? 0);

    const facilities = schoolData
        ? [
              { label: 'Girls Toilet', val: schoolData.has_girls_toilet, icon: <ShieldAlert size={14} /> },
              { label: 'Boys Toilet', val: schoolData.has_boys_toilet, icon: <ShieldAlert size={14} /> },
              { label: 'Handwash Stations', val: schoolData.has_handwash, icon: <Zap size={14} /> },
              { label: 'Barrier-Free Ramp', val: schoolData.has_ramp, icon: <Crosshair size={14} /> },
              { label: 'Grid Electricity', val: schoolData.has_electricity, icon: <Zap size={14} /> },
              { label: 'Boundary Wall', val: schoolData.has_boundary_wall, icon: <Building size={14} /> },
          ]
        : [];

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow="Risk Diagnostics"
                title="Risk Profiler"
                subtitle="Structured UDISE+ structural baseline, facility compliance, and automated vulnerability teardown."
            />

            <div className="section-card" style={{ marginBottom: '1.5rem', padding: '1.15rem 1.35rem' }}>
                <form onSubmit={handleSearch} className="filter-bar" style={{ marginBottom: 0 }}>
                    <div className="search-input-wrap">
                        <Search className="search-input-icon" size={17} />
                        <input
                            className="input-field search-input-field tabular"
                            placeholder="Enter school UDISE / pseudocode (e.g. 1003076)"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            aria-label="School UDISE code"
                        />
                    </div>
                    <button type="submit" className="btn btn-primary" disabled={loading || !query.trim()}>
                        {loading ? 'Compiling Profile...' : 'Extract Risk Profile'}
                    </button>
                </form>
            </div>

            {error && <StatusBanner type="error" message={error} onDismiss={() => setError(null)} />}

            {loading ? (
                <div style={{ display: 'grid', gap: '1.5rem' }}>
                    <SkeletonPanel height={110} />
                    <div className="split-grid">
                        <SkeletonPanel height={320} />
                        <SkeletonPanel height={320} />
                    </div>
                </div>
            ) : !schoolData || !riskData ? (
                <EmptyState
                    icon={<ShieldAlert size={24} />}
                    title="Select a School to Audit"
                    description="Lookup any UDISE code to analyze RTE compliance facilities, weighted risk vectors, and threshold breaches."
                    action={
                        <button
                            type="button"
                            className="btn"
                            onClick={() => {
                                setQuery('1003076');
                                runProfileLookup('1003076');
                            }}
                        >
                            Audit sample UDISE 1003076
                        </button>
                    }
                />
            ) : (
                <div className="animate-fade-in">
                    {/* Hero Summary Strip */}
                    <section className="profile-hero">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', minWidth: 0 }}>
                            <div className="kpi-icon-box" style={{ width: '48px', height: '48px' }}>
                                <Building size={22} />
                            </div>
                            <div style={{ minWidth: 0 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                                    <h2 style={{ fontSize: '1.35rem', margin: 0, fontWeight: 800 }}>
                                        {schoolData.school_name || `School ${schoolData.pseudocode}`}
                                    </h2>
                                    <span className={`badge ${riskScore >= 70 ? 'badge-danger' : riskScore >= 35 ? 'badge-warning' : 'badge-success'}`}>
                                        {riskScore >= 70 ? 'High Risk' : riskScore >= 35 ? 'Moderate Risk' : 'Low Risk'}
                                    </span>
                                </div>
                                <div className="tabular" style={{ color: 'var(--text-muted)', fontSize: '0.84rem', marginTop: '3px' }}>
                                    UDISE {schoolData.pseudocode} • <span style={{ textTransform: 'capitalize' }}>{schoolData.school_level || 'primary'}</span> Level
                                </div>
                            </div>
                        </div>

                        <div className="profile-hero-scores tabular">
                            <div
                                className="profile-score-box"
                                style={{ borderColor: riskScore >= 70 ? 'var(--status-rejected-border)' : undefined }}
                            >
                                <div className="kpi-label" style={{ marginBottom: '0.3rem' }}>Aggregate Risk</div>
                                <div
                                    className="kpi-value"
                                    style={{
                                        fontSize: '2rem',
                                        color: riskScore >= 70 ? 'var(--status-rejected)' : riskScore >= 35 ? 'var(--status-flagged)' : 'var(--status-approved)',
                                    }}
                                >
                                    {riskScore.toFixed(1)}
                                </div>
                            </div>
                            <div className="profile-score-box">
                                <div className="kpi-label" style={{ marginBottom: '0.3rem' }}>Urgency Index</div>
                                <div className="kpi-value" style={{ fontSize: '2rem', color: 'var(--accent-purple)' }}>
                                    {urgencyScore.toFixed(1)}
                                </div>
                            </div>
                        </div>
                    </section>

                    <div className="split-grid">
                        {/* Left Column: Capacity + Compliance Checklist */}
                        <div className="section-card">
                            <div className="section-header">
                                <div className="section-header-title">
                                    <BookOpen size={18} color="var(--accent-blue)" />
                                    <h3>UDISE+ Structural Baseline</h3>
                                </div>
                            </div>

                            <div className="stat-mini-grid" style={{ marginBottom: '1.35rem' }}>
                                <div className="glass-card" style={{ padding: '0.9rem 1rem' }}>
                                    <div className="kpi-label">Total Students</div>
                                    <div className="kpi-value tabular" style={{ fontSize: '1.35rem', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <Users size={15} color="var(--accent-blue)" /> {(schoolData.total_students ?? 0).toLocaleString()}
                                    </div>
                                </div>
                                <div className="glass-card" style={{ padding: '0.9rem 1rem' }}>
                                    <div className="kpi-label">Available Staff</div>
                                    <div className="kpi-value tabular" style={{ fontSize: '1.35rem', marginTop: '4px' }}>
                                        {schoolData.total_tch ?? 0}
                                    </div>
                                </div>
                                <div className="glass-card" style={{ padding: '0.9rem 1rem' }}>
                                    <div className="kpi-label">Pupil-Teacher Ratio</div>
                                    <div className="kpi-value tabular" style={{ fontSize: '1.35rem', marginTop: '4px' }}>
                                        {typeof schoolData.ptr === 'number' ? `${schoolData.ptr.toFixed(1)}:1` : '—'}
                                    </div>
                                </div>
                                <div className="glass-card" style={{ padding: '0.9rem 1rem' }}>
                                    <div className="kpi-label">Active Classrooms</div>
                                    <div className="kpi-value tabular" style={{ fontSize: '1.35rem', marginTop: '4px' }}>
                                        {schoolData.classrooms_total ?? 0}
                                    </div>
                                </div>
                            </div>

                            <div className="kpi-label" style={{ marginBottom: '0.6rem' }}>Facility Compliance Matrix</div>
                            <div style={{ display: 'grid', gap: '0.55rem' }}>
                                {facilities.map((fac) => {
                                    const ok = Number(fac.val) === 1;
                                    return (
                                        <div className="facility-pill" key={fac.label}>
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                                                {fac.icon}
                                                {fac.label}
                                            </span>
                                            <span className={`badge ${ok ? 'badge-success' : 'badge-danger'}`}>
                                                {ok ? <><CheckCircle size={11} /> Compliant</> : <><AlertTriangle size={11} /> Missing</>}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Right Column: Risk Vectors, Threshold Flags & Formatted Baseline Metrics Table */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                            <div className="section-card">
                                <div className="section-header">
                                    <div className="section-header-title">
                                        <ShieldAlert size={18} color="var(--status-flagged)" />
                                        <h3>Risk Breakdown Vectors</h3>
                                    </div>
                                </div>

                                <div style={{ display: 'grid', gap: '0.85rem', marginBottom: '1.35rem' }}>
                                    {Object.entries(riskData.breakdown || {}).map(([factor, rawScore]) => {
                                        const score = Number(rawScore ?? 0);
                                        const maxWeight = FACTOR_MAX[factor] || 25;
                                        const widthPct = Math.min(100, Math.max(0, (score / maxWeight) * 100));
                                        return (
                                            <div className="vector-row" key={factor}>
                                                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
                                                    {factor.replace(/_/g, ' ')}
                                                </span>
                                                <div className="progress-track">
                                                    <div
                                                        className="progress-fill"
                                                        style={{
                                                            width: `${widthPct}%`,
                                                            background: widthPct >= 60 ? 'var(--status-rejected)' : 'var(--accent-primary)',
                                                        }}
                                                    />
                                                </div>
                                                <span className="tabular" style={{ fontSize: '0.8rem', fontWeight: 800, textAlign: 'right', minWidth: '64px' }}>
                                                    {score.toFixed(1)} / {maxWeight}
                                                </span>
                                            </div>
                                        );
                                    })}
                                </div>

                                <div className="kpi-label" style={{ marginBottom: '0.6rem' }}>Threshold Breach Checks</div>
                                <div style={{ display: 'grid', gap: '0.55rem' }}>
                                    {detectedFlags.length > 0 ? (
                                        detectedFlags.map((flag) => (
                                            <div key={flag} className="rule-check-item severity-critical" style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                                <AlertTriangle size={15} color="var(--status-rejected)" style={{ flexShrink: 0 }} />
                                                <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{flag}</span>
                                            </div>
                                        ))
                                    ) : (
                                        <div className="rule-check-item severity-supporting" style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', color: 'var(--status-approved)', fontWeight: 600 }}>
                                            <CheckCircle size={15} style={{ flexShrink: 0 }} />
                                            <span>No critical localized threshold breaches detected.</span>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="section-card">
                                <div className="section-header">
                                    <div className="section-header-title">
                                        <Activity size={18} color="var(--status-approved)" />
                                        <h3>Computed Baseline Metrics</h3>
                                    </div>
                                </div>

                                <div className="data-table-wrap" style={{ boxShadow: 'none' }}>
                                    <table>
                                        <thead>
                                            <tr>
                                                <th>Metric</th>
                                                <th style={{ textAlign: 'right' }}>Computed Value</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {Object.entries(riskData.key_metrics || {}).map(([metric, val]) => (
                                                <tr key={metric}>
                                                    <td style={{ textTransform: 'capitalize', fontWeight: 600, color: 'var(--text-secondary)' }}>
                                                        {metric.replace(/_/g, ' ')}
                                                    </td>
                                                    <td className="tabular" style={{ textAlign: 'right', fontWeight: 700, color: 'var(--text-primary)' }}>
                                                        {formatMetricValue(metric, val)}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default SchoolProfile;
