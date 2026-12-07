import React, { useState } from 'react';
import { Search, Building, Users, TrendingUp, Calculator, BarChart2, GraduationCap } from 'lucide-react';
import api from '../api';
import { PageHeader, StatusBanner, EmptyState, SkeletonPanel } from '../components/UiPrimitives';

const SchoolDirectory = () => {
    const [query, setQuery] = useState('');
    const [school, setSchool] = useState(null);
    const [forecast, setForecast] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    const runSearch = async (rawQuery) => {
        const trimmed = rawQuery.trim();
        if (!trimmed) return;

        setLoading(true);
        setError(null);
        setSchool(null);
        setForecast(null);

        try {
            const schoolRes = await api.get(`/school/${encodeURIComponent(trimmed)}`);
            const s = schoolRes.data;
            setSchool(s);

            const forecastRes = await api.post('/forecast', {
                school_pseudocode: s.pseudocode,
                total_students: s.total_students ?? 0,
                total_tch: Math.max(s.total_tch || 1, 1),
                classrooms_total: Math.max(s.classrooms_total || 1, 1),
                school_level: s.school_level || 'primary',
                years_ahead: 5,
            }).catch(() => null);

            setForecast(forecastRes?.data || null);
        } catch (err) {
            setSchool(null);
            setForecast(null);
            setError(err.response?.data?.detail || 'Institution profile not found in database.');
        } finally {
            setLoading(false);
        }
    };

    const handleSearch = (e) => {
        e.preventDefault();
        runSearch(query);
    };

    const riskBadgeClass = (level) => {
        if (level === 'High') return 'badge-danger';
        if (level === 'Medium') return 'badge-warning';
        return 'badge-success';
    };

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow="UDISE+ Directory"
                title="Institution Search"
                subtitle="Lookup verified school baseline metrics, risk tier, and 5-year enrollment forecasts."
            />

            <div className="section-card" style={{ marginBottom: '1.75rem' }}>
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
                        {loading ? 'Searching...' : 'Search UDISE Base'}
                    </button>
                </form>
            </div>

            {error && <StatusBanner type="error" message={error} onDismiss={() => setError(null)} />}

            {loading ? (
                <div style={{ display: 'grid', gap: '1.5rem' }}>
                    <SkeletonPanel height={190} />
                    <SkeletonPanel height={200} />
                </div>
            ) : !school ? (
                <EmptyState
                    icon={<Search size={24} />}
                    title="Search by UDISE Code"
                    description="Enter a registered school UDISE identifier to inspect staffing ratios, classroom baselines, and 5-year projections."
                    action={
                        <button
                            type="button"
                            className="btn"
                            onClick={() => {
                                setQuery('1003076');
                                runSearch('1003076');
                            }}
                        >
                            Try sample UDISE 1003076
                        </button>
                    }
                />
            ) : (
                <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                    <div className="split-grid">
                        <div className="section-card">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1.5rem' }}>
                                <div className="kpi-icon-box" style={{ width: '46px', height: '46px' }}>
                                    <Building size={22} />
                                </div>
                                <div>
                                    <h2 style={{ fontSize: '1.35rem', fontWeight: 800, margin: 0 }}>{school.school_name}</h2>
                                    <p className="tabular" style={{ color: 'var(--text-muted)', fontSize: '0.84rem', margin: '0.25rem 0 0' }}>
                                        UDISE {school.pseudocode} • {school.school_level || 'primary'}
                                    </p>
                                </div>
                            </div>

                            <div className="kpi-grid kpi-grid-3" style={{ marginBottom: 0 }}>
                                <div className="glass-card" style={{ padding: '1rem' }}>
                                    <div className="kpi-label" style={{ marginBottom: '0.4rem' }}>Enrollment</div>
                                    <div className="kpi-value" style={{ fontSize: '1.45rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                        <Users size={17} color="var(--accent-blue)" /> {(school.total_students ?? 0).toLocaleString()}
                                    </div>
                                </div>
                                <div className="glass-card" style={{ padding: '1rem' }}>
                                    <div className="kpi-label" style={{ marginBottom: '0.4rem' }}>Teaching Staff</div>
                                    <div className="kpi-value" style={{ fontSize: '1.45rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                        <GraduationCap size={17} color="var(--accent-purple)" /> {school.total_tch ?? 0}
                                    </div>
                                </div>
                                <div className="glass-card" style={{ padding: '1rem' }}>
                                    <div className="kpi-label" style={{ marginBottom: '0.4rem' }}>Classrooms</div>
                                    <div className="kpi-value" style={{ fontSize: '1.45rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                        <Calculator size={17} color="var(--accent-cyan)" /> {school.classrooms_total ?? 0}
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="section-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center', minHeight: '220px' }}>
                            <div className="kpi-label" style={{ marginBottom: '0.75rem' }}>AI Threat Index</div>
                            <div
                                className="kpi-value tabular"
                                style={{
                                    fontSize: '3.1rem',
                                    color:
                                        (school.risk_score ?? 0) >= 70
                                            ? 'var(--status-rejected)'
                                            : (school.risk_score ?? 0) >= 35
                                              ? 'var(--status-flagged)'
                                              : 'var(--text-primary)',
                                }}
                            >
                                {Number(school.risk_score ?? 0).toFixed(1)}
                            </div>
                            <div style={{ marginTop: '0.75rem' }}>
                                <span className={`badge ${riskBadgeClass(school.risk_level)}`}>
                                    {school.risk_level || 'Low'} Priority
                                </span>
                            </div>
                        </div>
                    </div>

                    {forecast && (
                        <div className="section-card">
                            <div className="section-header">
                                <div className="section-header-title">
                                    <BarChart2 size={18} color="var(--accent-purple)" />
                                    <h3>Enrollment Projections (5-Year AI Forecast)</h3>
                                </div>
                                <span className="badge badge-info">5-Year Horizon</span>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '0.85rem', marginBottom: '1.25rem' }}>
                                {(forecast.projected_enrollment || []).map((proj) => {
                                    const baseStudents = Number(school.total_students ?? 0);
                                    const pct = baseStudents > 0 ? ((proj.projected_students / baseStudents - 1) * 100) : 0;
                                    const pctLabel = `${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%`;
                                    return (
                                        <div key={proj.year} className="glass-card tabular" style={{ padding: '1rem', textAlign: 'center' }}>
                                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase', marginBottom: '0.35rem' }}>
                                                Year {proj.year}
                                            </div>
                                            <div style={{ fontSize: '1.3rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                                                {proj.projected_students}
                                            </div>
                                            <div
                                                style={{
                                                    fontSize: '0.72rem',
                                                    fontWeight: 700,
                                                    color: pct >= 0 ? 'var(--status-approved)' : 'var(--status-rejected)',
                                                    marginTop: '0.35rem',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '3px',
                                                }}
                                            >
                                                <TrendingUp size={11} /> {pctLabel}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            {forecast.final_year_projection && (
                                <div
                                    style={{
                                        background: 'var(--accent-primary-soft)',
                                        border: '1px solid var(--accent-primary-border)',
                                        padding: '1.1rem 1.25rem',
                                        borderRadius: 'var(--radius)',
                                        display: 'flex',
                                        flexWrap: 'wrap',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        gap: '1rem',
                                    }}
                                >
                                    <div>
                                        <div style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                                            Capacity Exhaustion Oracle
                                        </div>
                                        <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                                            Predicted incremental requirements for Year {forecast.final_year_projection.year}
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', gap: '1.75rem' }} className="tabular">
                                        <div style={{ textAlign: 'right' }}>
                                            <div style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                                                +{forecast.final_year_projection.classrooms_needed ?? 0}
                                            </div>
                                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 600 }}>Rooms</div>
                                        </div>
                                        <div style={{ textAlign: 'right' }}>
                                            <div style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                                                +{forecast.final_year_projection.teachers_needed ?? 0}
                                            </div>
                                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 600 }}>Staff</div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default SchoolDirectory;
