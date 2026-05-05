"""
Metadata Sheet Analyzer — Flask Backend
Handles file upload, data profiling, and SQL query execution.
"""

import os
import sqlite3
import json
import re
import uuid
from flask import Flask, render_template, request, jsonify, session

import pandas as pd
import numpy as np
import requests as req_lib
from bs4 import BeautifulSoup

app = Flask(__name__)
app.secret_key = 'meta-analyzer-secret-key-2026'

UPLOAD_FOLDER = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'uploads')
os.makedirs(UPLOAD_FOLDER, exist_ok=True)
app.config['UPLOAD_FOLDER'] = UPLOAD_FOLDER
app.config['MAX_CONTENT_LENGTH'] = 50 * 1024 * 1024  # 50MB max

# In-memory storage for parsed data (keyed by session)
# In production, use Redis or similar
parsed_data_store = {}


def sanitize_table_name(name):
    """Sanitize a string to be a valid SQLite table name."""
    sanitized = re.sub(r'[^a-zA-Z0-9_]', '_', str(name))
    if sanitized[0].isdigit():
        sanitized = 'tbl_' + sanitized
    return sanitized.lower()


def detect_column_type(series):
    """Detect the dominant data type of a pandas Series."""
    non_null = series.dropna()
    if len(non_null) == 0:
        return 'empty'
    
    # Try numeric
    numeric_count = pd.to_numeric(non_null, errors='coerce').notna().sum()
    if numeric_count / len(non_null) > 0.8:
        return 'numeric'
    
    # Try datetime
    try:
        datetime_count = pd.to_datetime(non_null, errors='coerce', infer_datetime_format=True).notna().sum()
        if datetime_count / len(non_null) > 0.8:
            return 'datetime'
    except Exception:
        pass
    
    return 'text'


def profile_dataframe(df):
    """Generate profiling stats for a DataFrame."""
    total_rows = len(df)
    total_cols = len(df.columns)
    
    # Duplicate rows
    duplicate_rows = int(df.duplicated().sum())
    
    # Per-column stats
    columns_stats = []
    total_nulls = 0
    
    for col in df.columns:
        null_count = int(df[col].isna().sum())
        # Also count empty strings as null
        if df[col].dtype == object:
            empty_str_count = int((df[col] == '').sum())
            null_count += empty_str_count
        
        total_nulls += null_count
        null_pct = round((null_count / total_rows * 100), 1) if total_rows > 0 else 0
        
        non_null_values = df[col].dropna()
        if df[col].dtype == object:
            non_null_values = non_null_values[non_null_values != '']
        
        duplicate_values = int(non_null_values.duplicated().sum())
        unique_values = int(non_null_values.nunique())
        col_type = detect_column_type(df[col])
        
        columns_stats.append({
            'name': str(col),
            'type': col_type,
            'total': total_rows,
            'nulls': null_count,
            'null_pct': null_pct,
            'duplicates': duplicate_values,
            'unique': unique_values
        })
    
    return {
        'total_rows': total_rows,
        'total_cols': total_cols,
        'total_nulls': total_nulls,
        'duplicate_rows': duplicate_rows,
        'columns': columns_stats
    }


def get_session_id():
    """Get or create a session ID."""
    if 'session_id' not in session:
        session['session_id'] = str(uuid.uuid4())
    return session['session_id']


def get_sqlite_connection(session_id):
    """Create an in-memory SQLite connection and load data."""
    conn = sqlite3.connect(':memory:')
    
    if session_id in parsed_data_store:
        for service_name, df in parsed_data_store[session_id]['dataframes'].items():
            table_name = sanitize_table_name(service_name)
            df.to_sql(table_name, conn, if_exists='replace', index=False)
    
    return conn


# ──────────────────────────────────────────
# Routes
# ──────────────────────────────────────────

@app.route('/')
def index():
    """Serve the main page."""
    return render_template('index.html')


@app.route('/api/upload', methods=['POST'])
def upload_file():
    """Handle file upload, parse, and return service summaries."""
    if 'file' not in request.files:
        return jsonify({'error': 'No file provided'}), 400
    
    file = request.files['file']
    if file.filename == '':
        return jsonify({'error': 'No file selected'}), 400
    
    # Validate file extension
    allowed_extensions = {'.xlsx', '.xls', '.csv'}
    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in allowed_extensions:
        return jsonify({'error': f'Invalid file type. Allowed: {", ".join(allowed_extensions)}'}), 400
    
    # Save file temporarily
    filepath = os.path.join(app.config['UPLOAD_FOLDER'], f"{uuid.uuid4()}{ext}")
    file.save(filepath)
    
    try:
        dataframes = {}
        
        if ext in ('.xlsx', '.xls'):
            # Read all sheets from Excel
            xls = pd.read_excel(filepath, sheet_name=None, engine='openpyxl')
            for sheet_name, df in xls.items():
                # Replace NaN with None for JSON serialization
                df = df.replace({np.nan: None})
                # Convert empty-ish values
                df = df.where(df.notna(), None)
                dataframes[sheet_name] = df
        else:
            # CSV — single service
            df = pd.read_csv(filepath)
            df = df.replace({np.nan: None})
            df = df.where(df.notna(), None)
            service_name = os.path.splitext(file.filename)[0]
            dataframes[service_name] = df
        
        # Store in session
        session_id = get_session_id()
        parsed_data_store[session_id] = {
            'filename': file.filename,
            'dataframes': dataframes
        }
        
        # Generate summaries for all services
        services = []
        for name, df in dataframes.items():
            profile = profile_dataframe(df)
            table_name = sanitize_table_name(name)
            services.append({
                'name': name,
                'table_name': table_name,
                'total_rows': profile['total_rows'],
                'total_cols': profile['total_cols'],
                'total_nulls': profile['total_nulls'],
                'duplicate_rows': profile['duplicate_rows']
            })
        
        return jsonify({
            'success': True,
            'filename': file.filename,
            'service_count': len(services),
            'services': services
        })
    
    except Exception as e:
        return jsonify({'error': f'Failed to parse file: {str(e)}'}), 500
    
    finally:
        # Clean up uploaded file
        if os.path.exists(filepath):
            os.remove(filepath)


@app.route('/api/service/<service_name>', methods=['GET'])
def get_service_detail(service_name):
    """Return detailed column-level stats for a specific service."""
    session_id = get_session_id()
    
    if session_id not in parsed_data_store:
        return jsonify({'error': 'No file uploaded. Please upload a file first.'}), 404
    
    dataframes = parsed_data_store[session_id]['dataframes']
    
    if service_name not in dataframes:
        return jsonify({'error': f'Service "{service_name}" not found.'}), 404
    
    df = dataframes[service_name]
    profile = profile_dataframe(df)
    
    # Data preview (first 100 rows)
    preview_df = df.head(100)
    preview_data = []
    for _, row in preview_df.iterrows():
        row_data = {}
        for col in preview_df.columns:
            val = row[col]
            if val is None or (isinstance(val, float) and np.isnan(val)):
                row_data[str(col)] = None
            else:
                row_data[str(col)] = str(val)
        preview_data.append(row_data)
    
    return jsonify({
        'success': True,
        'service_name': service_name,
        'table_name': sanitize_table_name(service_name),
        'profile': profile,
        'preview': {
            'columns': [str(c) for c in df.columns],
            'rows': preview_data,
            'total_rows': len(df),
            'showing': min(100, len(df))
        }
    })


@app.route('/api/query', methods=['POST'])
def execute_query():
    """Execute a SQL query against the loaded data."""
    session_id = get_session_id()
    
    if session_id not in parsed_data_store:
        return jsonify({'error': 'No file uploaded. Please upload a file first.'}), 404
    
    data = request.get_json()
    if not data or 'query' not in data:
        return jsonify({'error': 'No query provided.'}), 400
    
    sql_query = data['query'].strip()
    if not sql_query:
        return jsonify({'error': 'Query cannot be empty.'}), 400
    
    # Basic safety check — only allow SELECT statements
    if not sql_query.upper().startswith('SELECT'):
        return jsonify({'error': 'Only SELECT queries are allowed.'}), 400
    
    try:
        conn = get_sqlite_connection(session_id)
        cursor = conn.execute(sql_query)
        columns = [description[0] for description in cursor.description] if cursor.description else []
        rows = cursor.fetchall()
        conn.close()
        
        # Convert to list of dicts
        results = []
        for row in rows:
            row_dict = {}
            for i, col in enumerate(columns):
                val = row[i]
                if val is None:
                    row_dict[col] = None
                else:
                    row_dict[col] = str(val)
            results.append(row_dict)
        
        return jsonify({
            'success': True,
            'columns': columns,
            'rows': results,
            'row_count': len(results)
        })
    
    except sqlite3.Error as e:
        return jsonify({'error': f'SQL Error: {str(e)}'}), 400
    except Exception as e:
        return jsonify({'error': f'Query failed: {str(e)}'}), 500


@app.route('/api/tables', methods=['GET'])
def list_tables():
    """List all available table names for reference in SQL queries."""
    session_id = get_session_id()
    
    if session_id not in parsed_data_store:
        return jsonify({'error': 'No file uploaded.'}), 404
    
    tables = []
    for name in parsed_data_store[session_id]['dataframes']:
        tables.append({
            'service_name': name,
            'table_name': sanitize_table_name(name)
        })
    
    return jsonify({'success': True, 'tables': tables})


@app.route('/api/scrape-url', methods=['POST'])
def scrape_url():
    """Scrape metadata from a given URL and convert them to services."""
    data = request.get_json()
    if not data or 'url' not in data:
        return jsonify({'error': 'No URL provided.'}), 400

    url = data['url'].strip()
    if not url:
        return jsonify({'error': 'URL cannot be empty.'}), 400

    if not url.startswith(('http://', 'https://')):
        url = 'https://' + url

    try:
        headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
        response = req_lib.get(url, headers=headers, timeout=10)
        response.raise_for_status()

        soup = BeautifulSoup(response.content, 'html.parser')

        # Extract all meta tags
        meta_tags = []
        for tag in soup.find_all('meta'):
            attrs = dict(tag.attrs)
            if attrs:
                meta_tags.append(attrs)

        # Categorize meta tags
        og_tags = []
        twitter_tags = []
        standard_tags = []
        other_tags = []

        for meta in meta_tags:
            prop = meta.get('property', '')
            name = meta.get('name', '')
            content = meta.get('content', '')
            
            if prop.startswith('og:'):
                og_tags.append({'Tag_Key': prop, 'Tag_Value': content})
            elif name.startswith('twitter:') or prop.startswith('twitter:'):
                twitter_tags.append({'Tag_Key': name or prop, 'Tag_Value': content})
            elif name in ('description', 'keywords', 'author', 'viewport', 'robots', 'generator', 'theme-color'):
                standard_tags.append({'Tag_Key': name, 'Tag_Value': content})
            elif name or prop:
                other_tags.append({'Tag_Key': name or prop, 'Tag_Value': content})
            else:
                # charset, http-equiv etc
                for k, v in meta.items():
                    if k != 'content':
                        other_tags.append({'Tag_Key': k, 'Tag_Value': v})

        # Create DataFrames
        dataframes_to_add = {}
        # Clean domain name for service name (shorter version)
        domain_raw = url.split('//')[-1].split('/')[0].replace('www.', '')
        domain = re.sub(r'[^a-zA-Z0-9]', '_', domain_raw).strip('_')
        
        if standard_tags:
            dataframes_to_add[f"{domain}_Standard"] = pd.DataFrame(standard_tags)
        if og_tags:
            dataframes_to_add[f"{domain}_OpenGraph"] = pd.DataFrame(og_tags)
        if twitter_tags:
            dataframes_to_add[f"{domain}_Twitter"] = pd.DataFrame(twitter_tags)
        if other_tags:
            dataframes_to_add[f"{domain}_Other"] = pd.DataFrame(other_tags)

        # Overwrite global store for this session (same as file upload)
        session_id = get_session_id()
        
        # Replace NaN with None for JSON serialization
        for name, df in dataframes_to_add.items():
            df = df.replace({np.nan: None})
            dataframes_to_add[name] = df.where(df.notna(), None)

        parsed_data_store[session_id] = {
            'filename': url,
            'dataframes': dataframes_to_add
        }

        # Generate summaries for all services currently in session
        services = []
        for name, df in parsed_data_store[session_id]['dataframes'].items():
            profile = profile_dataframe(df)
            table_name = sanitize_table_name(name)
            services.append({
                'name': name,
                'table_name': table_name,
                'total_rows': profile['total_rows'],
                'total_cols': profile['total_cols'],
                'total_nulls': profile['total_nulls'],
                'duplicate_rows': profile['duplicate_rows']
            })

        return jsonify({
            'success': True,
            'filename': url,
            'service_count': len(services),
            'services': services
        })

    except req_lib.exceptions.Timeout:
        return jsonify({'error': 'Request timed out. Try again.'}), 408
    except req_lib.exceptions.ConnectionError:
        return jsonify({'error': 'Could not connect to the URL.'}), 400
    except req_lib.exceptions.HTTPError as e:
        return jsonify({'error': f'HTTP Error: {e.response.status_code}'}), 400
    except Exception as e:
        return jsonify({'error': f'Failed to scrape: {str(e)}'}), 500


if __name__ == '__main__':
    app.run(debug=True, port=5000)
