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

    const runForecastLookup = async (rawQuery, horizonYears = years) => {
        const trimmed = rawQuery.trim();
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
                years_ahead: Number(horizonYears),
            });

            setForecast({ ...forecastRes.data, school });
        } catch (err) {
            setError(err.response?.data?.detail || 'Algorithm failed to resolve predictive paths for this UDISE.');
            setForecast(null);
        } finally {
            setLoading(false);
        }
    };

    const handleSimulationRequest = (e) => {
        e.preventDefault();
        runForecastLookup(query, years);
    };

    const projections = forecast?.projected_enrollment || [];
    const maxVal = Math.max(...projections.map((p) => Number(p.projected_students || 0)), 1);
    const finalYear = forecast?.final_year_projection || {};
    const baseStudents = Number(forecast?.current_students ?? 0);
    const finalStudents = Number(finalYear.students ?? 0);
    const delta = finalStudents - baseStudents;

    return (
        <div className="animate-fade-in">
            <PageHeader
                eyebrow="Predictive Modeling"
                title="AI Forecaster"
                subtitle="XGBoost-powered multi-year student enrollment projections and classroom capacity oracle."
            />

            {/* Full-Width Compact Parameters Bar */}
            <div className="section-card" style={{ marginBottom: '1.5rem', padding: '1.2rem 1.4rem' }}>
                <form
                    onSubmit={handleSimulationRequest}
                    style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(240px, 1.4fr) minmax(220px, 1fr) auto',
                        gap: '1rem 1.25rem',
                        alignItems: 'end',
                    }}
                >
                    <div>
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

                    <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem' }}>
                            <label className="input-label" htmlFor="forecast-years" style={{ marginBottom: 0 }}>
                                Projection Horizon
                            </label>
                            <span className="badge badge-info tabular">+{years} Years</span>
                        </div>
                        <input
                            id="forecast-years"
                            type="range"
                            min="3"
                            max="10"
                            step="1"
                            style={{ width: '100%', height: '38px', cursor: 'pointer' }}
                            value={years}
                            onChange={(e) => setYears(Number(e.target.value))}
                        />
                    </div>

                    <button type="submit" className="btn btn-primary" disabled={loading || !query.trim()}>
                        {loading ? 'Simulating...' : 'Run Projection Model'}
                    </button>
                </form>
            </div>

            {error && <StatusBanner type="error" message={error} onDismiss={() => setError(null)} />}

            {loading ? (
                <div style={{ display: 'grid', gap: '1.5rem' }}>
                    <SkeletonPanel height={140} />
                    <SkeletonPanel height={260} />
                </div>
            ) : !forecast ? (
                <EmptyState
                    icon={<TrendingUp size={24} />}
                    title="Awaiting Projection Parameters"
                    description="Enter a UDISE code and select a multi-year forecast horizon to generate classroom and staffing requirement trajectories."
                    action={
                        <button
                            type="button"
                            className="btn"
                            onClick={() => {
                                setQuery('1003076');
                                runForecastLookup('1003076', years);
                            }}
                        >
                            Forecast sample UDISE 1003076
                        </button>
                    }
                />
            ) : (
                <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                    <div className="section-card">
                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginBottom: '1.25rem' }}>
                            <div>
                                <h2 style={{ fontSize: '1.3rem', margin: '0 0 0.2rem', fontWeight: 800 }}>
                                    {forecast.school?.school_name || `School ${forecast.school?.pseudocode}`}
                                </h2>
                                <p className="tabular" style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                                    UDISE {forecast.school?.pseudocode} • <span style={{ textTransform: 'capitalize' }}>{forecast.school?.school_level}</span> Level
                                </p>
                            </div>
                            <span className="badge badge-success">
                                <TrendingUp size={13} /> Model Active ({forecast.assumptions?.annual_growth_rate ?? '5%'} Growth)
                            </span>
                        </div>

                        <div className="kpi-grid kpi-grid-4" style={{ marginBottom: 0 }}>
                            <KpiCard label="Base Enrollment" value={baseStudents.toLocaleString()} />
                            <KpiCard
                                label={`Projected Year ${finalYear.year ?? years}`}
                                value={finalStudents.toLocaleString()}
                            />
                            <KpiCard
                                label="Net Enrollment Delta"
                                value={delta >= 0 ? `+${delta}` : delta}
                                tone={delta > 0 ? 'warning' : 'success'}
                            />
                            <KpiCard
                                label="Assumed Growth Rate"
                                value={forecast.assumptions?.annual_growth_rate ?? '5%'}
                                icon={<TrendingUp size={15} />}
                            />
                        </div>
                    </div>

                    {/* Chart + Year-by-Year Breakdown Table */}
                    <div className="split-grid">
                        <div className="section-card">
                            <div className="section-header">
                                <div className="section-header-title">
                                    <BarChart size={18} color="var(--accent-blue)" />
                                    <h3>Temporal Enrollment Curve</h3>
                                </div>
                            </div>

                            {projections.length === 0 ? (
                                <EmptyState
                                    icon={<BarChart size={22} />}
                                    title="No Projection Points"
                                    description="No year-by-year points were returned."
                                />
                            ) : (
                                <div className="chart-frame">
                                    <div className="chart-bars">
                                        {projections.map((proj, idx) => {
                                            const heightPct = Math.min(100, Math.max(8, (Number(proj.projected_students || 0) / maxVal) * 100));
                                            const isFinal = idx === projections.length - 1;
                                            return (
                                                <div key={proj.year} className="chart-col">
                                                    <div className="chart-value tabular">{proj.projected_students}</div>
                                                    <div className="chart-bar-wrap">
                                                        <div
                                                            className={`chart-bar ${isFinal ? 'is-final' : ''}`}
                                                            style={{ height: `${heightPct}%` }}
                                                        />
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                    <div className="chart-labels">
                                        {projections.map((proj) => (
                                            <div key={proj.year} className="chart-axis-label tabular">
                                                Yr {proj.year}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="section-card">
                            <div className="section-header">
                                <div className="section-header-title">
                                    <TrendingUp size={18} color="var(--accent-purple)" />
                                    <h3>Year-by-Year Schedule</h3>
                                </div>
                            </div>

                            <div className="data-table-wrap" style={{ boxShadow: 'none' }}>
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Horizon</th>
                                            <th style={{ textAlign: 'right' }}>Students</th>
                                            <th style={{ textAlign: 'right' }}>vs Base</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {projections.map((proj) => {
                                            const diff = Number(proj.projected_students || 0) - baseStudents;
                                            const pct = baseStudents > 0 ? (diff / baseStudents) * 100 : 0;
                                            return (
                                                <tr key={proj.year}>
                                                    <td className="tabular" style={{ fontWeight: 700 }}>Year {proj.year}</td>
                                                    <td className="tabular" style={{ textAlign: 'right', fontWeight: 700, color: 'var(--text-primary)' }}>
                                                        {Number(proj.projected_students || 0).toLocaleString()}
                                                    </td>
                                                    <td className="tabular" style={{ textAlign: 'right' }}>
                                                        <span className={`badge ${diff >= 0 ? 'badge-info' : 'badge-warning'}`}>
                                                            {diff >= 0 ? `+${diff}` : diff} ({pct >= 0 ? `+${pct.toFixed(0)}%` : `${pct.toFixed(0)}%`})
                                                        </span>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>

                    <div className="split-grid-balanced">
                        <div className="section-card">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '0.85rem' }}>
                                <div className={`kpi-icon-box ${(finalYear.classrooms_needed ?? 0) > 0 ? 'tone-danger' : 'tone-success'}`}>
                                    <Database size={16} />
                                </div>
                                <span style={{ fontSize: '0.9rem', fontWeight: 700 }}>Infrastructure Gap Oracle</span>
                            </div>
                            <div className="kpi-value tabular" style={{ fontSize: '1.9rem' }}>
                                +{finalYear.classrooms_needed ?? 0}{' '}
                                <span style={{ fontSize: '0.92rem', color: 'var(--text-muted)', fontWeight: 600 }}>Classrooms</span>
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
                                <span style={{ fontSize: '0.9rem', fontWeight: 700 }}>Staffing Gap Oracle</span>
                            </div>
                            <div className="kpi-value tabular" style={{ fontSize: '1.9rem' }}>
                                +{finalYear.teachers_needed ?? 0}{' '}
                                <span style={{ fontSize: '0.92rem', color: 'var(--text-muted)', fontWeight: 600 }}>Teachers</span>
                            </div>
                            <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: '0.5rem 0 0' }}>
                                Required by Year {finalYear.year ?? years} based on state PTR norm ({finalYear.ptr_threshold ?? 35}:1).
                            </p>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Forecaster;
