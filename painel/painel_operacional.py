# -*- coding: utf-8 -*-
"""
Painel Operacional - Confirmação de Agenda via WhatsApp (Edição Premium Obsidian Indigo)
====================================================
Interface gráfica moderna de alta fidelidade visual, com suporte a executável 
Node portátil embutido. Baseado em paleta escurecida minimalista (SaaS Dark Mode).
"""

import os
import sys
import json
import csv
import logging
import threading
import subprocess
import platform
from datetime import datetime, timedelta
from logging.handlers import RotatingFileHandler
from typing import List, Dict, Tuple, Optional, Any, Union, Callable

import customtkinter as ctk
from tkinter import ttk, messagebox
import pandas as pd
from PIL import Image

# Bibliotecas de autenticação do Google
import gspread
from google.oauth2.service_account import Credentials

# =========================================================
# CAMINHOS E DIRETÓRIOS
# =========================================================
PASTA_GUI: str = os.path.dirname(os.path.abspath(__file__))
PASTA_PROJETO: str = os.path.dirname(PASTA_GUI)
PASTA_BOT: str = os.path.join(PASTA_PROJETO, "bot")

CONFIG_PAINEL_PATH: str = os.path.join(PASTA_GUI, "painel_config.json")
BOT_CLIENTES_CSV: str = os.path.join(PASTA_BOT, "clientes.csv")
BOT_CONFIG_JSON: str = os.path.join(PASTA_BOT, "config.json")
BOT_RESULTADOS_JSON: str = os.path.join(PASTA_BOT, "resultados.json")
BOT_STATUS_JSON: str = os.path.join(PASTA_BOT, "status.json")
LOGOTIPO_PATH: str = os.path.join(PASTA_GUI, "logo_operacional.png")
CAMINHOS_LOG_ARQUIVO: str = os.path.join(PASTA_GUI, "painel_operacional.log")
FLAG_PARADA_PATH: str = os.path.join(PASTA_BOT, "stop.flag")

# =========================================================
# FONTES DE DADOS
# =========================================================
CAMINHO_OFS: str = os.path.join(PASTA_PROJETO, "OFS_GERAL.csv")
CREDENCIAIS_GOOGLE_PATH: str = os.path.join(PASTA_PROJETO, "google_credentials.json")
SHEET_ID: str = "SEU_ID_DA_PLANILHA_GOOGLE"
ABA_FORMS: str = "Respostas ao formulário 1"

# =========================================================
# SISTEMA DE LOGS ROTATIVOS
# =========================================================
logger: logging.Logger = logging.getLogger("PainelOperacional")
logger.setLevel(logging.INFO)

formatter: logging.Formatter = logging.Formatter(
    '[%(asctime)s] [%(levelname)s] %(message)s', 
    datefmt='%Y-%m-%d %H:%M:%S'
)

try:
    file_handler: RotatingFileHandler = RotatingFileHandler(
        CAMINHOS_LOG_ARQUIVO, 
        maxBytes=5*1024*1024, 
        backupCount=3, 
        encoding="utf-8"
    )
    file_handler.setFormatter(formatter)
    logger.addHandler(file_handler)
except Exception as e:
    sys.stderr.write(f"Erro ao inicializar arquivo de log rotativo: {e}\n")

stream_handler: logging.StreamHandler = logging.StreamHandler(sys.stdout)
stream_handler.setFormatter(formatter)
logger.addHandler(stream_handler)

# =========================================================
# PALETA DE CORES OBSIDIAN MINIMALIST
# =========================================================
FUNDO_RETRO: str = "#0B0B0E"
FUNDO_INPUTS: str = "#14141B"
TEXTO_RETRO: str = "#F3F4F6"
TEXTO_MUTED: str = "#9CA3AF"
BORDA_RETRO: str = "#22222E"

ACCENT_INDIGO: str = "#4F46E5"
ACCENT_BLUE: str = "#2563EB"
ACCENT_CYAN: str = "#06B6D4"

FONTE_FAMILIA_TITULO: str = "Segoe UI"  
FONTE_FAMILIA_LEITURA: str = "Segoe UI"       

FONTE_TITULO: Tuple[str, int, str] = (FONTE_FAMILIA_TITULO, 16, "bold")
FONTE_SUBTITULO: Tuple[str, int, str] = (FONTE_FAMILIA_TITULO, 11, "bold")
FONTE_TEXTO: Tuple[str, int] = (FONTE_FAMILIA_LEITURA, 10)

# Configuração de fonte para o console (TAMANHO REDUZIDO)
FONTE_CONSOLE: Tuple[str, int] = ("Consolas", 9)


def criar_janela_retro(parent: Any, titulo: str, cor_barra: str = ACCENT_INDIGO, **kwargs: Any) -> Tuple[ctk.CTkFrame, ctk.CTkFrame]:
    outer = ctk.CTkFrame(parent, fg_color=FUNDO_INPUTS, corner_autenticador=8, border_width=1, border_color=BORDA_RETRO, **kwargs)
    header = ctk.CTkFrame(outer, fg_color="transparent")
    header.pack(fill="x", side="top", padx=14, pady=(12, 6))
    marcador = ctk.CTkFrame(header, fg_color=cor_barra, width=4, height=14, corner_autenticador=2)
    marcador.pack(side="left", padx=(0, 8))
    marcador.pack_propagate(False)
    lbl_titulo = ctk.CTkLabel(header, text=titulo, font=(FONTE_FAMILIA_TITULO, 12, "bold"), text_color=TEXTO_RETRO)
    lbl_titulo.pack(side="left")
    content = ctk.CTkFrame(outer, fg_color="transparent")
    content.pack(fill="both", expand=True, padx=14, pady=(0, 14))
    return outer, content


def botao_retro(parent: Any, text: str, command: Callable[[], None], cor: str = ACCENT_INDIGO, **kwargs: Any) -> ctk.CTkButton:
    kwargs.setdefault('height', 36)
    return ctk.CTkButton(
        parent, text=text, command=command,
        fg_color=cor, hover_color="#6366F1", text_color="#FFFFFF",
        corner_autenticador=4, border_width=0,
        font=(FONTE_FAMILIA_TITULO, 11, "bold"),
        **kwargs
    )


# =========================================================
# FUNÇÕES DE PROCESSAMENTO DE DADOS
# =========================================================
def tratar_chave(coluna: pd.Series) -> pd.Series:
    return coluna.astype(str).str.split('.').str[0].str.strip()


def parse_data_flexivel(data_str: Any) -> Union[pd.Timestamp, Any]:
    if pd.isna(data_str) or str(data_str).strip() == '':
        return pd.NaT
    texto = str(data_str).strip()
    for fmt in ['%d/%m/%Y', '%d/%m/%y', '%d-%m-%Y', '%d-%m-%y']:
        try:
            return pd.to_datetime(texto, format=fmt, dayfirst=True, errors='raise').normalize()
        except (ValueError, TypeError):
            continue
    return pd.to_datetime(texto, dayfirst=True, errors='coerce')


def normalizar_telefone(numero_bruto: Any) -> str:
    digitos = ''.join(ch for ch in str(numero_bruto) if ch.isdigit())
    if not digitos:
        return ''
    if digitos.startswith('55') and len(digitos) >= 12:
        return digitos
    if len(digitos) in (10, 11):
        return '55' + digitos
    return digitos


def carregar_ofs(caminho: str) -> pd.DataFrame:
    if not os.path.exists(caminho):
        raise FileNotFoundError(f"Arquivo não localizado em: {caminho}")
    df = pd.read_csv(caminho, encoding='utf-8-sig')
    df.columns = df.columns.str.strip()
    return df


def carregar_forms(sheet_id: str, aba: str, credenciais_path: str) -> pd.DataFrame:
    if not os.path.exists(credenciais_path):
        raise FileNotFoundError(f"Credenciais do Google não localizadas em: {credenciais_path}")
    
    scopes: List[str] = ["https://spreadsheets.google.com/feeds", "https://www.googleapis.com/auth/drive"]
    creds: Credentials = Credentials.from_service_account_file(credenciais_path, scopes=scopes)
    client: gspread.Client = gspread.authorize(creds)
    sheet: gspread.Spreadsheet = client.open_by_key(sheet_id)
    worksheet: gspread.Worksheet = sheet.worksheet(aba)
    dados: List[Dict[str, Any]] = worksheet.get_all_records()
    return pd.DataFrame(dados)


def filtrar_pendentes(
    ofs: pd.DataFrame, 
    forms: Optional[pd.DataFrame], 
    data_alvo_str: str, 
    janela_alvo: str,
    tipos_servico_alvo: Optional[List[str]] = None
) -> Tuple[pd.DataFrame, List[str]]:
    """Filtra OS pendentes usando as colunas reais da planilha.
    
    tipos_servico_alvo: lista de tipos de atividade selecionados (uma OS é
    incluída se corresponder a QUALQUER um deles). Lista vazia/None = TODOS.
    """
    avisos: List[str] = []
    
    col_nome_ofs = 'Nome'
    col_endereco_ofs = 'Endereço'
    
    if 'Telefone Celular' in ofs.columns:
        col_tel_ofs = 'Telefone Celular'
    elif 'Telefone' in ofs.columns:
        col_tel_ofs = 'Telefone'
    else:
        col_tel_ofs = None
    
    col_tel_fallback = 'Telefone' if 'Telefone' in ofs.columns and col_tel_ofs == 'Telefone Celular' else None
    col_janela_ofs = 'Intervalo de Tempo'
    
    if 'Tipo de Atividade.1' in ofs.columns:
        col_tipo_servico_ofs = 'Tipo de Atividade.1'
    elif 'Tipo de Atividade' in ofs.columns:
        col_tipo_servico_ofs = 'Tipo de Atividade'
    else:
        col_tipo_servico_ofs = None
    
    col_os_ofs = 'Ordem de Serviço'
    col_data_ofs = 'Data'
    col_operador_ofs = 'Recurso'
    
    faltando = []
    for nome, col in [('Nome', col_nome_ofs), ('Endereço', col_endereco_ofs), ('Ordem de Serviço', col_os_ofs), ('Data', col_data_ofs)]:
        if col not in ofs.columns:
            faltando.append(nome)
    if col_tel_ofs is None:
        faltando.append('Telefone/Telefone Celular')
    
    if faltando:
        raise ValueError(f"Colunas ausentes na planilha: {', '.join(faltando)}")
    
    df = ofs.copy()
    
    if col_tel_fallback:
        df['TELEFONE_FINAL'] = df[col_tel_ofs].fillna(df[col_tel_fallback])
        col_tel_ofs = 'TELEFONE_FINAL'
    
    if col_tipo_servico_ofs and col_tipo_servico_ofs in df.columns:
        valores = df[col_tipo_servico_ofs].dropna().astype(str).str.strip().unique()
        logger.info(f"Tipos em '{col_tipo_servico_ofs}' ({len(valores)}): {sorted(valores)}")
    
    tipos_normalizados = [
        t.strip() for t in (tipos_servico_alvo or [])
        if t and t.strip().upper() != "TODOS"
    ]

    if tipos_normalizados and col_tipo_servico_ofs and col_tipo_servico_ofs in df.columns:
        df_tipo = df[col_tipo_servico_ofs].astype(str).str.strip().str.upper()

        mascara_total = pd.Series(False, index=df.index)
        tipos_nao_encontrados: List[str] = []

        for tipo in tipos_normalizados:
            tipo_upper = tipo.upper()
            mascara = df_tipo.str.contains(tipo_upper, na=False)

            if not mascara.any():
                if 'ATIVA' in tipo_upper:
                    mascara = df_tipo.str.contains('ATIVA', na=False)
                elif 'MUDAN' in tipo_upper:
                    mascara = df_tipo.str.contains('MUDAN', na=False)
                elif 'REPARO' in tipo_upper:
                    mascara = df_tipo.str.contains('REPARO', na=False)
                elif 'UPGRADE' in tipo_upper or 'DOWNGRADE' in tipo_upper:
                    mascara = df_tipo.str.contains('UPGRADE|DOWNGRADE', na=False)

            if not mascara.any():
                tipos_nao_encontrados.append(tipo)

            mascara_total = mascara_total | mascara

        df = df[mascara_total]

        if tipos_nao_encontrados:
            avisos.append(f"Nenhum registro encontrado para: {', '.join(tipos_nao_encontrados)}")
        if len(df) == 0:
            avisos.append(f"Nenhum registro dos tipos selecionados foi encontrado")
    
    df['DATA_NORM'] = df[col_data_ofs].apply(parse_data_flexivel)
    data_alvo = parse_data_flexivel(data_alvo_str)
    
    if pd.isna(data_alvo):
        raise ValueError(f"Data inválida: {data_alvo_str}")
    
    df = df[df['DATA_NORM'] == data_alvo]
    
    if col_janela_ofs in df.columns and janela_alvo != 'AMBAS':
        df_janela = df[col_janela_ofs].astype(str).str.strip().str.upper()
        if janela_alvo == 'MANHÃ':
            df = df[df_janela.str.contains('MANHÃ|MANHA|MANH|AM', na=False)]
        elif janela_alvo == 'TARDE':
            df = df[df_janela.str.contains('TARDE|TARD|PM', na=False)]
    
    if df.empty:
        return pd.DataFrame(columns=['nome', 'numero', 'data', 'janela', 'endereco', 'ordem_servico', 'operador', 'tipo_servico']), avisos
    
    df['OS_CLEAN'] = tratar_chave(df[col_os_ofs])
    
    status_dict: Dict[str, str] = {}
    if forms is not None and not forms.empty:
        col_os_forms = None
        for col in forms.columns:
            col_lower = col.lower().strip()
            if ('ordem' in col_lower and ('serviço' in col_lower or 'servico' in col_lower)) or col_lower == 'os':
                col_os_forms = col
                break
        
        col_status_forms = None
        for col in forms.columns:
            col_lower = col.lower().strip()
            if 'status' in col_lower or 'situa' in col_lower or 'confirma' in col_lower:
                col_status_forms = col
                break
        
        if col_os_forms and col_status_forms:
            for _, row in forms.iterrows():
                try:
                    os_val = str(row[col_os_forms]).strip()
                    os_clean = tratar_chave(pd.Series([os_val])).iloc[0]
                    status_val = str(row[col_status_forms]).upper().strip()
                    if os_clean and os_clean != 'NAN' and os_clean != '':
                        if 'CONFIRMADO' in status_val:
                            status_dict[os_clean] = status_val
                        elif os_clean not in status_dict:
                            status_dict[os_clean] = status_val
                except Exception:
                    pass
    
    def ja_tratado(os_val: str) -> bool:
        st = status_dict.get(os_val, '')
        return 'CONFIRMADO' in st or 'CANCELADO' in st
    
    df['JA_TRATADO'] = df['OS_CLEAN'].apply(ja_tratado)
    pendentes = df[~df['JA_TRATADO']].copy()
    pendentes = pendentes.drop_duplicates(subset=['OS_CLEAN'])
    
    saida = pd.DataFrame({
        'nome': pendentes[col_nome_ofs].astype(str).str.strip(),
        'numero': pendentes[col_tel_ofs].apply(normalizar_telefone),
        'data': pendentes[col_data_ofs].astype(str).str.strip(),
        'janela': pendentes[col_janela_ofs].astype(str).str.strip() if col_janela_ofs in pendentes.columns else '',
        'endereco': pendentes[col_endereco_ofs].astype(str).str.strip(),
        'ordem_servico': pendentes['OS_CLEAN'],
        'operador': pendentes[col_operador_ofs].astype(str).str.strip() if col_operador_ofs in pendentes.columns else '',
        'tipo_servico': pendentes[col_tipo_servico_ofs].astype(str).str.strip() if col_tipo_servico_ofs and col_tipo_servico_ofs in pendentes.columns else '',
    })
    
    antes = len(saida)
    saida = saida[saida['numero'].str.len() >= 12]
    if antes > len(saida):
        avisos.append(f"{antes - len(saida)} registros com telefone inválido removidos")
    
    return saida.reset_index(drop=True), avisos


# =========================================================
# OPERADORES VÁLIDOS (precisa bater exatamente com as opções
# cadastradas no campo "OPERADOR" do Google Forms)
# =========================================================
OPERADORES_VALIDOS = ["OPERADOR", "operador", "OPERADOR", "OPERADOR", "OPERADOR", "OPERADOR"]


# =========================================================
# CONFIGURAÇÕES PADRÃO
# =========================================================
CONFIG_PADRAO: Dict[str, Any] = {
    "data_confirmacao": (datetime.now() + timedelta(days=1)).strftime("%d/%m/%Y"),
    "janela": "AMBAS",
    "tipos_servico": [],  # lista vazia = TODOS os tipos
    "mensagem_localizacao": "Para facilitar, poderia enviar a localização fixa do endereço? Pode ser pelo clipe 📎 > Localização, ou colando aqui o link de compartilhamento do Google Maps.",
    "mensagem_motivo_cancelamento": "Poxa, sem problemas! Qual é o motivo do cancelamento?",
    "delay_min": 5,
    "delay_max": 15,
    "espera_inicial_min": 10,
    "operador_padrao": "operador",
}


def carregar_config_painel() -> Dict[str, Any]:
    if os.path.exists(CONFIG_PAINEL_PATH):
        try:
            with open(CONFIG_PAINEL_PATH, "r", encoding="utf-8") as f:
                dados = json.load(f)
            cfg = CONFIG_PADRAO.copy()
            cfg.update(dados)
            # Compatibilidade com painéis antigos que salvavam "tipo_servico"
            # como string única em vez da lista "tipos_servico".
            if "tipos_servico" not in dados and "tipo_servico" in dados:
                antigo = str(dados.get("tipo_servico", "TODOS")).strip()
                cfg["tipos_servico"] = [] if antigo.upper() == "TODOS" else [antigo]
            return cfg
        except Exception:
            pass
    return json.loads(json.dumps(CONFIG_PADRAO))


def salvar_config_painel(cfg: Dict[str, Any]) -> None:
    try:
        with open(CONFIG_PAINEL_PATH, "w", encoding="utf-8") as f:
            json.dump(cfg, f, indent=2, ensure_ascii=False)
    except Exception as e:
        logger.exception(f"Falha ao salvar config: {e}")


# =========================================================
# APLICATIVO PRINCIPAL
# =========================================================
class PainelOperacional(ctk.CTk):
    def __init__(self) -> None:
        super().__init__()
        self.title("Painel Operacional • Central de Confirmação")
        self.geometry("1300x850")
        self.minsize(1100, 750)

        self.estilo_treeview: ttk.Style = ttk.Style()
        self.estilo_treeview.theme_use("clam")

        self.cfg: Dict[str, Any] = carregar_config_painel()
        self.df_pendentes: pd.DataFrame = pd.DataFrame()
        self.processo_bot: Optional[subprocess.Popen] = None

        self.configure(fg_color=FUNDO_RETRO)
        self._montar_layout()
        self.protocol("WM_DELETE_WINDOW", self._ao_fechar)
        
        self._log("Painel Operacional inicializado com sucesso.")
        self._atualizar_status_loop()

    def _montar_layout(self) -> None:
        header: ctk.CTkFrame = ctk.CTkFrame(self, fg_color="transparent")
        header.place(relx=0.02, rely=0.02, relwidth=0.96, relheight=0.09)

        logo_carregado: bool = False
        if os.path.exists(LOGOTIPO_PATH):
            try:
                img_raw = Image.open(LOGOTIPO_PATH)
                w, h = img_raw.size
                novo_h = 55
                novo_w = int(w * (novo_h / h))
                self.logo_img = ctk.CTkImage(light_image=img_raw, size=(novo_w, novo_h))
                self.lbl_logo = ctk.CTkLabel(header, image=self.logo_img, text="")
                self.lbl_logo.pack(side="left", padx=10, pady=5)
                logo_carregado = True
            except Exception:
                pass

        if not logo_carregado:
            ctk.CTkLabel(header, text="OPERACIONAL TELECOM", font=(FONTE_FAMILIA_TITULO, 24, "bold"), text_color=TEXTO_RETRO).pack(side="left", padx=10, pady=5)

        self.label_status_conexao: ctk.CTkLabel = ctk.CTkLabel(header, text="● Motor offline", font=FONTE_SUBTITULO, text_color="#FF3131")
        self.label_status_conexao.pack(side="right", padx=15, pady=5)

        self.tabview: ctk.CTkTabview = ctk.CTkTabview(
            self, fg_color=FUNDO_RETRO,
            segmented_button_fg_color=FUNDO_INPUTS,
            segmented_button_selected_color=ACCENT_INDIGO,
            segmented_button_selected_hover_color=ACCENT_INDIGO,
            segmented_button_unselected_color=FUNDO_INPUTS,
            segmented_button_unselected_hover_color="#1E1E2F",
            corner_autenticador=6, border_width=1, border_color=BORDA_RETRO,
            text_color=TEXTO_RETRO
        )
        self.tabview.place(relx=0.02, rely=0.12, relwidth=0.96, relheight=0.86)

        self.tab_filtro: ctk.CTkFrame = self.tabview.add("Filtro e Execução")
        self.tab_mensagens: ctk.CTkFrame = self.tabview.add("Textos do Bot")
        self.tab_resultados: ctk.CTkFrame = self.tabview.add("Painel de Controle")
        self.tab_console: ctk.CTkFrame = self.tabview.add("Console Motor")

        self._montar_tab_filtro()
        self._montar_tab_mensagens()
        self._montar_tab_resultados()
        self._montar_tab_console()

    def _montar_tab_filtro(self) -> None:
        tab = self.tab_filtro

        win_filtro, content_filtro = criar_janela_retro(tab, "Parâmetros de Busca", ACCENT_BLUE)
        win_filtro.pack(side="top", fill="x", padx=10, pady=(10, 5))

        row_data = ctk.CTkFrame(content_filtro, fg_color="transparent")
        row_data.pack(fill="x", pady=4)
        ctk.CTkLabel(row_data, text="Data do Atendimento:", font=FONTE_TEXTO, text_color=TEXTO_MUTED, width=150, anchor="w").pack(side="left", padx=5)
        self.entry_data = ctk.CTkEntry(row_data, width=120, height=26, corner_autenticador=4, border_width=1, border_color=BORDA_RETRO, fg_color=FUNDO_INPUTS, text_color=TEXTO_RETRO, placeholder_text="dd/mm/aaaa", font=FONTE_TEXTO)
        self.entry_data.insert(0, self.cfg["data_confirmacao"])
        self.entry_data.pack(side="left", padx=5)

        frame_datas_rapidas = ctk.CTkFrame(row_data, fg_color="transparent")
        frame_datas_rapidas.pack(side="left", padx=10)
        botao_retro(frame_datas_rapidas, "Hoje", lambda: self._set_data(0), cor=ACCENT_BLUE, height=24, width=60).pack(side="left", padx=2)
        botao_retro(frame_datas_rapidas, "Amanhã", lambda: self._set_data(1), cor=ACCENT_BLUE, height=24, width=65).pack(side="left", padx=2)

        row_janela = ctk.CTkFrame(content_filtro, fg_color="transparent")
        row_janela.pack(fill="x", pady=4)
        ctk.CTkLabel(row_janela, text="Período de Atendimento:", font=FONTE_TEXTO, text_color=TEXTO_MUTED, width=150, anchor="w").pack(side="left", padx=5)
        self.seg_janela = ctk.CTkSegmentedButton(row_janela, values=["MANHÃ", "TARDE", "AMBAS"], fg_color=FUNDO_INPUTS, selected_color=ACCENT_INDIGO, selected_hover_color=ACCENT_INDIGO, unselected_color=FUNDO_INPUTS, unselected_hover_color="#1E1E2F", text_color=TEXTO_RETRO, corner_autenticador=4, border_width=1, font=(FONTE_FAMILIA_TITULO, 10))
        self.seg_janela.set(self.cfg["janela"])
        self.seg_janela.pack(side="left", padx=5)

        row_tipo = ctk.CTkFrame(content_filtro, fg_color="transparent")
        row_tipo.pack(fill="x", pady=4)
        ctk.CTkLabel(row_tipo, text="Tipo de Atividade:", font=FONTE_TEXTO, text_color=TEXTO_MUTED, width=150, anchor="w").pack(side="left", padx=5, anchor="n")

        frame_checks_tipo = ctk.CTkFrame(row_tipo, fg_color="transparent")
        frame_checks_tipo.pack(side="left", padx=5)

        tipos_servico = ["Ativação", "Mudança de Endereço", "Reparo", "Upgrade/Downgrade"]
        tipos_marcados = set(self.cfg.get("tipos_servico", []))
        self.checks_tipo_servico: Dict[str, ctk.CTkCheckBox] = {}
        for tipo in tipos_servico:
            var = ctk.StringVar(value="on" if tipo in tipos_marcados else "off")
            chk = ctk.CTkCheckBox(
                frame_checks_tipo, text=tipo, font=FONTE_TEXTO, text_color=TEXTO_RETRO,
                fg_color=ACCENT_INDIGO, hover_color=ACCENT_BLUE, border_color=BORDA_RETRO,
                variable=var, onvalue="on", offvalue="off", checkbox_width=18, checkbox_height=18,
            )
            chk.pack(side="left", padx=(0, 14))
            self.checks_tipo_servico[tipo] = chk

        ctk.CTkLabel(row_tipo, text="(nenhum marcado = todos os tipos)", font=("Segoe UI", 9), text_color=TEXTO_MUTED).pack(side="left", padx=10, anchor="n")

        self.btn_filtrar = botao_retro(tab, "Aplicar filtros e cruzar dados", self._on_filtrar, cor=ACCENT_INDIGO)
        self.btn_filtrar.pack(side="top", pady=5)

        self.label_resumo_filtro = ctk.CTkLabel(tab, text="", font=FONTE_TEXTO, text_color=TEXTO_RETRO)
        self.label_resumo_filtro.pack(side="top", pady=2)

        self.btn_disparo = botao_retro(tab, "Exportar lista e iniciar disparo", self._on_disparar, cor=ACCENT_INDIGO)
        self.btn_disparo.pack(side="bottom", fill="x", padx=10, pady=(5, 10))

        win_tabela, content_tabela = criar_janela_retro(tab, "Lista de Envio Pendente", ACCENT_CYAN)
        win_tabela.pack(side="top", fill="both", expand=True, padx=10, pady=5)
        self.tree_pendentes = self._criar_treeview(content_tabela, ["nome", "numero", "data", "janela", "endereco", "ordem_servico", "tipo_servico"], altura=16)

    def _tipos_servico_selecionados(self) -> List[str]:
        return [tipo for tipo, chk in self.checks_tipo_servico.items() if chk.get() == "on"]

    def _set_data(self, dias: int) -> None:
        data = (datetime.now() + timedelta(days=dias)).strftime("%d/%m/%Y")
        self.entry_data.delete(0, "end")
        self.entry_data.insert(0, data)

    def _criar_treeview(self, parent: Any, colunas: List[str], altura: int = 4) -> ttk.Treeview:
        self.estilo_treeview.configure("Retro.Treeview", background=FUNDO_INPUTS, fieldbackground=FUNDO_INPUTS, foreground=TEXTO_RETRO, rowheight=24, font=(FONTE_FAMILIA_LEITURA, 9))
        self.estilo_treeview.configure("Retro.Treeview.Heading", background=FUNDO_RETRO, foreground=TEXTO_RETRO, font=(FONTE_FAMILIA_TITULO, 9, "bold"))
        self.estilo_treeview.map("Retro.Treeview", background=[("selected", ACCENT_INDIGO)])

        tree = ttk.Treeview(parent, columns=colunas, show="headings", style="Retro.Treeview", height=altura)
        
        titulos = {"nome": "NOME", "numero": "TELEFONE", "data": "DATA", "janela": "TURNO", "endereco": "ENDEREÇO", "ordem_servico": "OS", "tipo_servico": "TIPO ATIVIDADE"}
        larguras = {"nome": 180, "numero": 120, "data": 100, "janela": 80, "endereco": 300, "ordem_servico": 100, "tipo_servico": 150}
        
        for c in colunas:
            tree.heading(c, text=titulos.get(c, c.upper()))
            tree.column(c, width=larguras.get(c, 150), anchor="w")
        
        tree.tag_configure("oddrow", background="#111116")
        tree.tag_configure("evenrow", background="#181822")
        tree.pack(fill="both", expand=True, padx=2, pady=2)
        return tree

    def _montar_tab_mensagens(self) -> None:
        tab = self.tab_mensagens
        scroll = ctk.CTkScrollableFrame(tab, fg_color="transparent", scrollbar_button_color=ACCENT_INDIGO, scrollbar_button_hover_color=ACCENT_BLUE)
        scroll.pack(fill="both", expand=True, padx=2, pady=2)

        w2, c2 = criar_janela_retro(scroll, "Localização Geográfica", ACCENT_BLUE)
        w2.pack(fill="x", padx=10, pady=5)
        ctk.CTkLabel(c2, text="Mensagem pedindo localização após confirmação:", font=FONTE_TEXTO, text_color=TEXTO_RETRO).pack(anchor="w", padx=5)
        self.entry_msg_localizacao = ctk.CTkEntry(c2, height=26, corner_autenticador=4, border_width=1, border_color=BORDA_RETRO, fg_color=FUNDO_INPUTS, text_color=TEXTO_RETRO, font=FONTE_TEXTO)
        self.entry_msg_localizacao.insert(0, self.cfg["mensagem_localizacao"])
        self.entry_msg_localizacao.pack(fill="x", padx=5, pady=5)

        w3, c3 = criar_janela_retro(scroll, "Motivo de Cancelamento", ACCENT_INDIGO)
        w3.pack(fill="x", padx=10, pady=5)
        ctk.CTkLabel(c3, text="Pergunta para motivo do cancelamento:", font=FONTE_TEXTO, text_color=TEXTO_RETRO).pack(anchor="w", padx=5)
        self.entry_msg_motivo = ctk.CTkEntry(c3, height=26, corner_autenticador=4, border_width=1, border_color=BORDA_RETRO, fg_color=FUNDO_INPUTS, text_color=TEXTO_RETRO, font=FONTE_TEXTO)
        self.entry_msg_motivo.insert(0, self.cfg["mensagem_motivo_cancelamento"])
        self.entry_msg_motivo.pack(fill="x", padx=5, pady=5)

        w4, c4 = criar_janela_retro(scroll, "Controle Anti-Bloqueio", ACCENT_CYAN)
        w4.pack(fill="x", padx=10, pady=5)
        frame_delay = ctk.CTkFrame(c4, fg_color="transparent")
        frame_delay.pack(fill="x", padx=5, pady=5)
        ctk.CTkLabel(frame_delay, text="Delay mínimo (min):", font=FONTE_TEXTO, text_color=TEXTO_MUTED).pack(side="left", padx=5)
        self.entry_delay_min = ctk.CTkEntry(frame_delay, width=80, height=26, corner_autenticador=4, border_width=1, fg_color=FUNDO_INPUTS, text_color=TEXTO_RETRO, font=FONTE_TEXTO)
        self.entry_delay_min.insert(0, str(self.cfg["delay_min"]))
        self.entry_delay_min.pack(side="left", padx=5)
        ctk.CTkLabel(frame_delay, text="Delay máximo (min):", font=FONTE_TEXTO, text_color=TEXTO_MUTED).pack(side="left", padx=25)
        self.entry_delay_max = ctk.CTkEntry(frame_delay, width=80, height=26, corner_autenticador=4, border_width=1, fg_color=FUNDO_INPUTS, text_color=TEXTO_RETRO, font=FONTE_TEXTO)
        self.entry_delay_max.insert(0, str(self.cfg["delay_max"]))
        self.entry_delay_max.pack(side="left", padx=5)

        frame_espera_inicial = ctk.CTkFrame(c4, fg_color="transparent")
        frame_espera_inicial.pack(fill="x", padx=5, pady=(0, 5))
        ctk.CTkLabel(frame_espera_inicial, text="Espera inicial após conectar (min):", font=FONTE_TEXTO, text_color=TEXTO_MUTED).pack(side="left", padx=5)
        self.entry_espera_inicial = ctk.CTkEntry(frame_espera_inicial, width=80, height=26, corner_autenticador=4, border_width=1, fg_color=FUNDO_INPUTS, text_color=TEXTO_RETRO, font=FONTE_TEXTO)
        self.entry_espera_inicial.insert(0, str(self.cfg["espera_inicial_min"]))
        self.entry_espera_inicial.pack(side="left", padx=5)
        ctk.CTkLabel(frame_espera_inicial, text="(tempo parado antes do 1º disparo, evita padrão robótico)", font=("Segoe UI", 9), text_color=TEXTO_MUTED).pack(side="left", padx=10)

        w5, c5 = criar_janela_retro(scroll, "Operador", ACCENT_BLUE)
        w5.pack(fill="x", padx=10, pady=5)
        row_op = ctk.CTkFrame(c5, fg_color="transparent")
        row_op.pack(fill="x", pady=2)
        ctk.CTkLabel(row_op, text="Nome do operador:", font=FONTE_TEXTO, text_color=TEXTO_MUTED, width=170, anchor="w").pack(side="left", padx=5)
        self.combo_gf_operador_padrao = ctk.CTkComboBox(
            row_op, values=OPERADORES_VALIDOS, state="readonly", height=26, corner_autenticador=4,
            border_width=1, border_color=BORDA_RETRO, fg_color=FUNDO_INPUTS,
            button_color=ACCENT_BLUE, button_hover_color=ACCENT_BLUE,
            dropdown_fg_color=FUNDO_INPUTS, dropdown_text_color=TEXTO_RETRO,
            text_color=TEXTO_RETRO, font=FONTE_TEXTO,
        )
        valor_atual = self.cfg.get("operador_padrao", "operador")
        if valor_atual not in OPERADORES_VALIDOS:
            valor_atual = "operador"
        self.combo_gf_operador_padrao.set(valor_atual)
        self.combo_gf_operador_padrao.pack(side="left", fill="x", expand=True, padx=5)

        w6, c6 = criar_janela_retro(scroll, "Classificação Inteligente (IA local)", ACCENT_CYAN)
        w6.pack(fill="x", padx=10, pady=5)
        self.chk_usar_ia = ctk.CTkCheckBox(
            c6, text="Usar IA local (Ollama + bge-m3) quando a palavra-chave não for suficiente",
            font=FONTE_TEXTO, text_color=TEXTO_RETRO, fg_color=ACCENT_INDIGO, hover_color="#6366F1"
        )
        if self.cfg.get("usar_ia", False):
            self.chk_usar_ia.select()
        self.chk_usar_ia.pack(anchor="w", pady=(2, 8))

        row_modelo = ctk.CTkFrame(c6, fg_color="transparent")
        row_modelo.pack(fill="x", pady=2)
        ctk.CTkLabel(row_modelo, text="Modelo de embedding (Ollama):", font=FONTE_TEXTO, text_color=TEXTO_MUTED, width=170, anchor="w").pack(side="left", padx=5)
        self.entry_modelo_ia = ctk.CTkEntry(row_modelo, height=26, corner_autenticador=4, border_width=1, border_color=BORDA_RETRO, fg_color=FUNDO_INPUTS, text_color=TEXTO_RETRO, font=FONTE_TEXTO)
        self.entry_modelo_ia.insert(0, self.cfg.get("modelo_ia", "bge-m3"))
        self.entry_modelo_ia.pack(side="left", fill="x", expand=True, padx=5)
        ctk.CTkLabel(c6, text="Requer o Ollama instalado e rodando (ollama.com) com 'ollama pull bge-m3'. A IA compara o sentido da resposta com exemplos de cada categoria — funciona mesmo se o cliente usar palavras diferentes das configuradas. Notas de voz não são processadas: o bot pede que o cliente responda por texto.", font=("Segoe UI", 9), text_color=TEXTO_MUTED, wraplength=600, justify="left").pack(anchor="w", pady=(6, 2))

        botao_retro(scroll, "Gravar configurações", self._salvar_configs_painel, cor=ACCENT_INDIGO).pack(pady=15)

    def _montar_tab_resultados(self) -> None:
        tab = self.tab_resultados
        win_dash, content_dash = criar_janela_retro(tab, "Indicadores de Desempenho", ACCENT_INDIGO)
        win_dash.pack(side="top", fill="x", padx=10, pady=(10, 5))

        self.labels_dashboard: Dict[str, ctk.CTkLabel] = {}
        specs = [("total", "Fila Total", TEXTO_RETRO), ("enviado", "Enviados", TEXTO_RETRO), ("confirmado", "Confirmados", ACCENT_CYAN), ("reagendar", "Reagendar", TEXTO_RETRO), ("cancelado", "Cancelados", TEXTO_RETRO), ("sem_classificar", "Divergentes", TEXTO_RETRO)]
        
        for i, (chave, titulo, cor) in enumerate(specs):
            f = ctk.CTkFrame(content_dash, fg_color=FUNDO_RETRO, corner_autenticador=6, border_width=1, border_color=BORDA_RETRO)
            f.grid(row=0, column=i, padx=5, pady=5, sticky="nsew")
            content_dash.grid_columnconfigure(i, weight=1)
            ctk.CTkLabel(f, text=titulo, font=(FONTE_FAMILIA_TITULO, 10), text_color=TEXTO_MUTED).pack(pady=(8, 1))
            lbl = ctk.CTkLabel(f, text="0", font=(FONTE_FAMILIA_TITULO, 18, "bold"), text_color=cor)
            lbl.pack(pady=(0, 8))
            self.labels_dashboard[chave] = lbl

        self.btn_limpar = botao_retro(tab, "Zerar histórico", self._on_limpar_resultados, cor=ACCENT_INDIGO, height=30)
        self.btn_limpar.pack(side="bottom", fill="x", padx=10, pady=(5, 10))

        win_res, content_res = criar_janela_retro(tab, "Respostas Consolidadas", ACCENT_CYAN)
        win_res.pack(side="bottom", fill="both", expand=True, padx=10, pady=5)
        self.tree_resultados = self._criar_treeview(content_res, ["nome", "numero", "ordem_servico", "status", "resposta", "motivo_cancelamento", "forms_status"])

    def _montar_tab_console(self) -> None:
        tab = self.tab_console
        win_log, content_log = criar_janela_retro(tab, "Console do Motor", ACCENT_INDIGO)
        win_log.pack(fill="both", expand=True, padx=10, pady=10)
        
        # Fonte menor (9px) para o console
        self.txt_log = ctk.CTkTextbox(
            content_log, 
            fg_color="#09090D", 
            text_color="#7CFA8C",
            font=FONTE_CONSOLE,  # Usando fonte Consolas tamanho 9
            corner_autenticador=4, 
            border_width=1, 
            border_color=BORDA_RETRO,
            wrap="none"
        )
        self.txt_log.pack(fill="both", expand=True, padx=2, pady=2)

    def _on_limpar_resultados(self) -> None:
        if self.processo_bot is not None and self.processo_bot.poll() is None:
            messagebox.showwarning("Motor Ativo", "Pare o motor antes de limpar o histórico.")
            return
        if not messagebox.askyesno("Limpeza", "Apagar todo o histórico?"):
            return
        for path in [BOT_RESULTADOS_JSON, BOT_STATUS_JSON, BOT_CLIENTES_CSV]:
            if os.path.exists(path):
                try:
                    os.remove(path)
                except Exception as e:
                    logger.error(f"Erro ao remover {path}: {e}")
        for lbl in self.labels_dashboard.values():
            lbl.configure(text="0")
        for tree in [self.tree_resultados, self.tree_pendentes]:
            for item in tree.get_children():
                tree.delete(item)
        self.df_pendentes = pd.DataFrame()
        self.label_resumo_filtro.configure(text="")
        self._log("Histórico limpo.")
        messagebox.showinfo("OK", "Histórico zerado.")

    def _salvar_configs_painel(self) -> None:
        try:
            self.cfg.update({
                "data_confirmacao": self.entry_data.get().strip(),
                "janela": self.seg_janela.get(),
                "tipos_servico": self._tipos_servico_selecionados(),
                "mensagem_localizacao": self.entry_msg_localizacao.get().strip(),
                "mensagem_motivo_cancelamento": self.entry_msg_motivo.get().strip(),
                "delay_min": self._int_seguro(self.entry_delay_min.get(), 5),
                "delay_max": self._int_seguro(self.entry_delay_max.get(), 15),
                "espera_inicial_min": self._int_seguro(self.entry_espera_inicial.get(), 10),
                "operador_padrao": self.combo_gf_operador_padrao.get().strip() or "operador",
                "usar_ia": bool(self.chk_usar_ia.get()),
                "modelo_ia": self.entry_modelo_ia.get().strip() or "bge-m3",
            })
            salvar_config_painel(self.cfg)
            self._log("Configurações salvas.")
        except Exception as e:
            logger.exception(f"Erro ao salvar config: {e}")

    @staticmethod
    def _int_seguro(valor: Any, padrao: int) -> int:
        try:
            return int(valor)
        except (TypeError, ValueError):
            return padrao

    def _on_filtrar(self) -> None:
        self._salvar_configs_painel()
        data_alvo = self.entry_data.get().strip()
        janela = self.seg_janela.get()
        tipos_servico = self._tipos_servico_selecionados()

        if not os.path.exists(CAMINHO_OFS):
            messagebox.showerror("Erro", f"Arquivo não encontrado:\n{CAMINHO_OFS}")
            return

        try:
            ofs = carregar_ofs(CAMINHO_OFS)
            self._log(f"Planilha carregada: {len(ofs)} registros")
        except Exception as e:
            messagebox.showerror("Erro", f"Falha ao carregar planilha:\n{e}")
            return

        forms = None
        if os.path.exists(CREDENCIAIS_GOOGLE_PATH) and SHEET_ID:
            try:
                forms = carregar_forms(SHEET_ID, ABA_FORMS, CREDENCIAIS_GOOGLE_PATH)
                self._log(f"Google Forms: {len(forms)} respostas")
            except Exception as e:
                self._log(f"Aviso: Google Forms indisponível ({e})", "warning")

        try:
            df, avisos = filtrar_pendentes(ofs, forms, data_alvo, janela, tipos_servico)
        except Exception as e:
            messagebox.showerror("Erro", str(e))
            return

        self.df_pendentes = df
        for item in self.tree_pendentes.get_children():
            self.tree_pendentes.delete(item)
        
        colunas = ["nome", "numero", "data", "janela", "endereco", "ordem_servico", "tipo_servico"]
        for idx, row in df.iterrows():
            tag = "evenrow" if idx % 2 == 0 else "oddrow"
            self.tree_pendentes.insert("", "end", values=[row.get(c, "") for c in colunas], tags=(tag,))

        tipo_msg = f" ({', '.join(tipos_servico)})" if tipos_servico else ""
        resumo = f"{len(df)} pendentes para {data_alvo} ({janela}){tipo_msg}."
        if avisos:
            resumo += " ⚠️ " + " | ".join(avisos)
        self.label_resumo_filtro.configure(text=resumo)
        self._log(f"Filtro concluído: {len(df)} registros")

    def _on_disparar(self) -> None:
        if self.df_pendentes.empty:
            messagebox.showwarning("Ação Bloqueada", "Nenhum registro para enviar.")
            return

        if not messagebox.askyesno("Confirmar", f"Iniciar envio para {len(self.df_pendentes)} clientes?"):
            return

        self._salvar_configs_painel()

        try:
            os.makedirs(PASTA_BOT, exist_ok=True)
            self.df_pendentes.to_csv(BOT_CLIENTES_CSV, index=False, encoding="utf-8")
        except Exception as e:
            messagebox.showerror("Erro", f"Falha ao gerar CSV:\n{e}")
            return

        bot_config = {
            "mensagemLocalizacao": self.entry_msg_localizacao.get().strip(),
            "mensagemMotivoCancelamento": self.entry_msg_motivo.get().strip(),
            "mensagemFallback": "Desculpe, não entendi. Responda SIM, REAGENDAR ou CANCELAR.",
            "mensagemAckReagendar": "Sem problemas! Entraremos em contato para reagendar.",
            "mensagemAckLocalizacaoRecebida": "Perfeito, confirmado! Obrigado 📍",
            "mensagemAckMotivoRecebido": "Entendido, cancelamento será processado.",
            "delayMinMinutos": self._int_seguro(self.entry_delay_min.get(), 5),
            "delayMaxMinutos": self._int_seguro(self.entry_delay_max.get(), 15),
            "esperaInicialMinutos": self._int_seguro(self.entry_espera_inicial.get(), 10),
            "palavrasConfirmar": ["sim", "confirmo", "confirmado", "confirmar", "ok", "blz", "beleza", "pode ser", "ta bom", "certo"],
            "palavrasReagendar": ["reagendar", "remarcar", "outro dia", "outro horario", "mudar", "trocar", "adiar"],
            "palavrasCancelar": ["cancelar", "cancela", "nao quero mais", "desistir", "desisto"],
            "comandoRelatorio": "relatorio",
            "operadorPadrao": self.cfg.get("operador_padrao", "operador"),
            "tiposServico": self._tipos_servico_selecionados(),
            "usarIA": bool(self.chk_usar_ia.get()),
            "modeloIA": self.entry_modelo_ia.get().strip() or "bge-m3",
        }

        try:
            with open(BOT_CONFIG_JSON, "w", encoding="utf-8") as f:
                json.dump(bot_config, f, indent=2, ensure_ascii=False)
        except Exception as e:
            messagebox.showerror("Erro", f"Falha ao salvar config.json:\n{e}")
            return

        self._iniciar_processo_bot()

    def _validar_executavel(self, cmd_node: str) -> Tuple[bool, str]:
        try:
            res = subprocess.run([cmd_node, "--version"], capture_output=True, text=True, timeout=3)
            if res.returncode == 0:
                return True, res.stdout.strip()
        except Exception as e:
            return False, str(e)
        return False, "Retorno inesperado"

    def _iniciar_processo_bot(self) -> None:
        if self.processo_bot is not None and self.processo_bot.poll() is None:
            messagebox.showinfo("Execução em andamento", "O motor já está rodando.")
            return

        sistema = platform.system()
        local_node = os.path.join(PASTA_BOT, "node.exe" if sistema == "Windows" else "node")
        cmd_node = local_node if os.path.exists(local_node) else "node"

        ok, ver = self._validar_executavel(cmd_node)
        if not ok:
            messagebox.showerror("Erro", f"Node.js inválido: {ver}")
            return
        
        self._log(f"Node.js: {ver}")

        node_modules = os.path.join(PASTA_BOT, "node_modules")
        if not os.path.isdir(node_modules):
            self._log("Instalando dependências...")
            try:
                npm = "npm.cmd" if sistema == "Windows" else "npm"
                subprocess.run([npm, "install"], cwd=PASTA_BOT, check=True)
            except Exception as e:
                messagebox.showerror("Erro", f"Falha ao instalar módulos:\n{e}")
                return

        try:
            self.processo_bot = subprocess.Popen(
                [cmd_node, "index.js"], cwd=PASTA_BOT,
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, encoding="utf-8", errors="replace", bufsize=1
            )
        except Exception as e:
            messagebox.showerror("Erro", f"Falha ao iniciar bot:\n{e}")
            return

        threading.Thread(target=self._ler_log_processo, daemon=True).start()
        self.tabview.set("Console Motor")

    def _ler_log_processo(self) -> None:
        if not self.processo_bot or not self.processo_bot.stdout:
            return
        try:
            for linha in self.processo_bot.stdout:
                self._log(linha.rstrip())
        except Exception as e:
            logger.error(f"Erro na leitura: {e}")

    def _log(self, texto: str, level: str = "info") -> None:
        # Detecta se é linha de QR Code
        is_qr_line = any(c in texto for c in ["▄", "█", "▀", "▌", "▐", "▖", "▗", "▘", "▙", "▚", "▛", "▜", "▝", "▞", "▟"])
        
        if is_qr_line:
            # Apenas imprime no terminal, não salva no log
            print(texto)
            sys.stdout.flush()
        else:
            if level == "error":
                logger.error(texto)
            elif level == "warning":
                logger.warning(texto)
            else:
                logger.info(texto)

        # Sempre exibe no console visual
        def escrever():
            try:
                self.txt_log.insert("end", texto + "\n")
                self.txt_log.see("end")
            except Exception:
                pass
        self.after(0, escrever)

    def _atualizar_status_loop(self) -> None:
        try:
            self._checar_status()
            self._checar_resultados()
        except Exception as e:
            logger.error(f"Erro update: {e}")
        self.after(4000, self._atualizar_status_loop)

    def _checar_status(self) -> None:
        if not os.path.exists(BOT_STATUS_JSON):
            return
        try:
            with open(BOT_STATUS_JSON, "r", encoding="utf-8") as f:
                status = json.load(f)
        except Exception:
            return

        if status.get("conectado"):
            if status.get("enviando"):
                txt = f"● Enviando ({status.get('enviados', 0)}/{status.get('total', 0)})"
                cor = "#39FF14"
            elif status.get("concluido"):
                txt = "● Concluído"
                cor = "#00FFFF"
            else:
                txt = "● Conectado"
                cor = "#00FFFF"
        elif status.get("qrDisponivel"):
            txt = "● Aguardando QR Code"
            cor = "#FFD700"
        else:
            txt = "● Motor offline"
            cor = "#FF3131"
        self.label_status_conexao.configure(text=txt, text_color=cor)

    def _checar_resultados(self) -> None:
        if not os.path.exists(BOT_RESULTADOS_JSON):
            return
        try:
            with open(BOT_RESULTADOS_JSON, "r", encoding="utf-8") as f:
                resultados = json.load(f)
        except Exception:
            return

        contagem = {"total": 0, "enviado": 0, "confirmado": 0, "reagendar": 0, "cancelado": 0, "sem_classificar": 0}
        for r in resultados.values():
            contagem["total"] += 1
            st = r.get("status", "")
            if st in contagem:
                contagem[st] += 1

        for chave, lbl in self.labels_dashboard.items():
            lbl.configure(text=str(contagem.get(chave, 0)))

        for item in self.tree_resultados.get_children():
            self.tree_resultados.delete(item)
        
        for idx, r in enumerate(resultados.values()):
            tag = "evenrow" if idx % 2 == 0 else "oddrow"
            self.tree_resultados.insert("", "end", values=[
                r.get("nome", ""), r.get("numero", ""), r.get("ordemServico", ""),
                r.get("status", ""), r.get("respostaTexto", ""),
                r.get("motivoCancelamento", ""), r.get("formsStatus", "")
            ], tags=(tag,))

    def _ao_fechar(self) -> None:
        self._log("Fechando...")
        self._salvar_configs_painel()
        
        if self.processo_bot is not None:
            if messagebox.askyesno("Sair", "Encerrar o bot também?"):
                try:
                    with open(FLAG_PARADA_PATH, "w") as f:
                        f.write("stop")
                except Exception:
                    pass
                try:
                    self.processo_bot.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    self.processo_bot.terminate()
                    try:
                        self.processo_bot.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        self.processo_bot.kill()
                try:
                    os.remove(FLAG_PARADA_PATH)
                except Exception:
                    pass
        self.destroy()


if __name__ == "__main__":
    app = PainelOperacional()
    app.mainloop()