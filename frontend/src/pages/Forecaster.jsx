import React, { useState } from 'react';
import { BarChart, Search, TrendingUp, Database, Users } from 'lucide-react';
import api from '../api';
import { PageHeader, KpiCard, StatusBanner, EmptyState, SkeletonPanel } from '../components/UiPrimitives';

const Forecaster = () => {
    const [query, setQuery] = useState('');
    const [years, setYears] = useState(5);
    const [forecast, setForecast] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    const handleSimulationRequest = async (e) => {
        e.preventDefault();
        const trimmed = query.trim();
        if (!trimmed) return;

        setLoading(true);
        setError(null);

        try {
            const schoolRes = await api.get(`/school/${encodeURIComponent(trimmed)}`);
            const school = schoolRes.data;

            const forecastRes = await api.post('/forecast', {
                school_pseudocode: school.pseudocode,
                total_students: school.total_students ?? 0,
                total_tch: Math.max(school.total_tch || 1, 1),
                classrooms_total: Math.max(school.classrooms_total || 1, 1),
                school_level: school.school_level || 'primary',
                years_ahead: Number(years),
            });

            setForecast({ ...forecastRes.data, school });
        } catch (err) {
            setError(err.response?.data?.detail || 'Algorithm failed to resolve predictive paths for this UDISE.');
            setForecast(null);
        } finally {
            setLoading(false);
        }
    };

    const projections = forecast?.projected_enrollment || [];
    const maxVal = Math.max(...projections.map((p) => Number(p.projected_students || 0)), 1);
    const finalYear = forecast?.final_year_projection || {};
    const delta = (finalYear.students ?? 0) - (forecast?.current_students ?? 0);

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow="Predictive Modeling"
                title="AI Forecaster"
                subtitle="XGBoost-powered multi-year student enrollment and classroom capacity projections."
            />

            <div className="split-grid-sidebar">
                <div className="section-card" style={{ position: 'sticky', top: '72px' }}>
                    <div className="section-header">
                        <div className="section-header-title">
                            <Database size={18} color="var(--accent-blue)" />
                            <h2>Projection Parameters</h2>
                        </div>
                    </div>

                    <form onSubmit={handleSimulationRequest}>
                        <div className="input-group">
                            <label className="input-label" htmlFor="forecast-udise">School Pseudocode (UDISE)</label>
                            <div className="search-input-wrap">
                                <Search className="search-input-icon" size={16} />
                                <input
                                    id="forecast-udise"
                                    className="input-field search-input-field tabular"
                                    placeholder="e.g. 1003076"
                                    value={query}
                                    onChange={(e) => setQuery(e.target.value)}
                                    required
                                />
                            </div>
                        </div>

                        <div className="input-group" style={{ marginBottom: '1.5rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                                <label className="input-label" htmlFor="forecast-years" style={{ marginBottom: 0 }}>
                                    Horizon (Years Ahead)
                                </label>
                                <span className="badge badge-info tabular">+{years} Years</span>
                            </div>
                            <input
                                id="forecast-years"
                                type="range"
                                min="3"
                                max="10"
                                step="1"
                                style={{ width: '100%', cursor: 'pointer' }}
                                value={years}
                                onChange={(e) => setYears(Number(e.target.value))}
                            />
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                                <span>3 yrs</span>
                                <span>10 yrs</span>
                            </div>
                        </div>

                        <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={loading}>
                            {loading ? 'Simulating...' : 'Run Projection Model'}
                        </button>
                    </form>

                    {error && (
                        <div style={{ marginTop: '1.25rem' }}>
                            <StatusBanner type="error" message={error} onDismiss={() => setError(null)} />
                        </div>
                    )}
                </div>

                <div>
                    {loading ? (
                        <div style={{ display: 'grid', gap: '1.5rem' }}>
                            <SkeletonPanel height={180} />
                            <SkeletonPanel height={240} />
                        </div>
                    ) : !forecast ? (
                        <EmptyState
                            icon={<TrendingUp size={24} />}
                            title="Awaiting Projection Parameters"
                            description="Enter a UDISE code and select a multi-year forecast horizon to generate classroom and staffing requirement trajectories."
                        />
                    ) : (
                        <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                            <div className="section-card">
                                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '1.35rem' }}>
                                    <div>
                                        <h2 style={{ fontSize: '1.35rem', margin: '0 0 0.25rem', fontWeight: 800 }}>
                                            {forecast.school?.school_name || `School ${forecast.school?.pseudocode}`}
                                        </h2>
                                        <p className="tabular" style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                                            UDISE {forecast.school?.pseudocode} • {forecast.school?.school_level} Level
                                        </p>
                                    </div>
                                    <span className="badge badge-success">
                                        <TrendingUp size={13} /> Model Active ({forecast.assumptions?.annual_growth_rate ?? '5%'} Growth)
                                    </span>
                                </div>

                                <div className="kpi-grid kpi-grid-3" style={{ marginBottom: 0 }}>
                                    <KpiCard label="Base Enrollment" value={(forecast.current_students ?? 0).toLocaleString()} />
                                    <KpiCard
                                        label={`Projected Year ${finalYear.year ?? years}`}
                                        value={(finalYear.students ?? 0).toLocaleString()}
                                    />
                                    <KpiCard
                                        label="Net Enrollment Delta"
                                        value={delta >= 0 ? `+${delta}` : delta}
                                        tone={delta > 0 ? 'warning' : 'success'}
                                    />
                                </div>
                            </div>

                            <div className="section-card">
                                <div className="section-header">
                                    <div className="section-header-title">
                                        <BarChart size={18} color="var(--accent-blue)" />
                                        <h3>Temporal Enrollment Distribution</h3>
                                    </div>
                                </div>

                                {projections.length === 0 ? (
                                    <EmptyState
                                        icon={<BarChart size={22} />}
                                        title="No Projection Points Returned"
                                        description="The forecasting engine did not return year-by-year points for this school."
                                    />
                                ) : (
                                    <div
                                        style={{
                                            display: 'flex',
                                            alignItems: 'flex-end',
                                            gap: '0.85rem',
                                            height: '240px',
                                            paddingTop: '1.75rem',
                                            paddingBottom: '2.2rem',
                                            borderBottom: '1px solid var(--border-subtle)',
                                        }}
                                    >
                                        {projections.map((proj, idx) => {
                                            const heightPct = Math.min(100, Math.max(6, (Number(proj.projected_students || 0) / maxVal) * 100));
                                            const isFinal = idx === projections.length - 1;
                                            return (
                                                <div
                                                    key={proj.year}
                                                    style={{
                                                        flex: 1,
                                                        display: 'flex',
                                                        flexDirection: 'column',
                                                        alignItems: 'center',
                                                        justifyContent: 'flex-end',
                                                        height: '100%',
                                                        position: 'relative',
                                                    }}
                                                >
                                                    <div
                                                        className="tabular"
                                                        style={{
                                                            fontSize: '0.76rem',
                                                            fontWeight: 700,
                                                            color: 'var(--text-primary)',
                                                            marginBottom: '6px',
                                                        }}
                                                    >
                                                        {proj.projected_students}
                                                    </div>
                                                    <div
                                                        style={{
                                                            width: '100%',
                                                            maxWidth: '56px',
                                                            height: `${heightPct}%`,
                                                            background: isFinal
                                                                ? 'linear-gradient(180deg, var(--accent-purple) 0%, rgba(167, 139, 250, 0.28) 100%)'
                                                                : 'linear-gradient(180deg, var(--accent-primary) 0%, rgba(59, 130, 246, 0.28) 100%)',
                                                            borderRadius: '6px 6px 0 0',
                                                            border: '1px solid var(--border-default)',
                                                            borderBottom: 'none',
                                                        }}
                                                    />
                                                    <div
                                                        className="tabular"
                                                        style={{
                                                            position: 'absolute',
                                                            bottom: '-1.75rem',
                                                            fontSize: '0.74rem',
                                                            fontWeight: 600,
                                                            color: 'var(--text-muted)',
                                                        }}
                                                    >
                                                        Yr {proj.year}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            <div className="split-grid-balanced">
                                <div className="section-card">
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '0.85rem' }}>
                                        <div className={`kpi-icon-box ${(finalYear.classrooms_needed ?? 0) > 0 ? 'tone-danger' : 'tone-success'}`}>
                                            <Database size={16} />
                                        </div>
                                        <span style={{ fontSize: '0.88rem', fontWeight: 700 }}>Infrastructure Gap Oracle</span>
                                    </div>
                                    <div className="kpi-value tabular" style={{ fontSize: '1.95rem' }}>
                                        +{finalYear.classrooms_needed ?? 0}{' '}
                                        <span style={{ fontSize: '0.95rem', color: 'var(--text-muted)', fontWeight: 600 }}>Classrooms</span>
                                    </div>
                                    <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '0.5rem 0 0' }}>
                                        Required by Year {finalYear.year ?? years} based on a density threshold of{' '}
                                        {forecast.assumptions?.target_classroom_density ?? 40} students/room.
                                    </p>
                                </div>

                                <div className="section-card">
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '0.85rem' }}>
                                        <div className={`kpi-icon-box ${(finalYear.teachers_needed ?? 0) > 0 ? 'tone-danger' : 'tone-success'}`}>
                                            <Users size={16} />
                                        </div>
                                        <span style={{ fontSize: '0.88rem', fontWeight: 700 }}>Staffing Gap Oracle</span>
                                    </div>
                                    <div className="kpi-value tabular" style={{ fontSize: '1.95rem' }}>
                                        +{finalYear.teachers_needed ?? 0}{' '}
                                        <span style={{ fontSize: '0.95rem', color: 'var(--text-muted)', fontWeight: 600 }}>Teachers</span>
                                    </div>
                                    <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '0.5rem 0 0' }}>
                                        Required by Year {finalYear.year ?? years} based on state PTR norm ({finalYear.ptr_threshold ?? 35}:1).
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default Forecaster;
