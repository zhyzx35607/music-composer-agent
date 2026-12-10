import { FileAudio, FileMusic, Music2 } from 'lucide-react'

interface DownloadButtonsProps {
  midiUrl: string
  audioUrl: string
  title?: string
  scoreKey?: string
  mock?: boolean
}

export default function DownloadButtons({ midiUrl, audioUrl, title, scoreKey, mock }: DownloadButtonsProps) {
  if (mock) {
    return (
      <div className="flex flex-wrap gap-3">
        <span className="px-5 py-3 bg-muted rounded-xl text-sm text-muted-foreground flex items-center gap-2">
          <FileMusic className="h-5 w-5" />
          MIDI（Mock 模式不可用）
        </span>
        <span className="px-5 py-3 bg-muted rounded-xl text-sm text-muted-foreground flex items-center gap-2">
          <FileAudio className="h-5 w-5" />
          WAV（Mock 模式不可用）
        </span>
      </div>
    )
  }

  const editorParams = new URLSearchParams({ midi: midiUrl })
  if (title) editorParams.set('title', title)
  if (scoreKey) editorParams.set('key', scoreKey)
  const numberedScoreParams = new URLSearchParams(editorParams)
  numberedScoreParams.set('numbered', '1')
  const audioExportUrl = (format: 'wav' | 'mp3') => {
    const params = new URLSearchParams(editorParams)
    params.set('audioFormat', format)
    return `./?${params}#/workstation`
  }

  return (
    <div className="flex flex-wrap gap-3">
      <a
        href={midiUrl}
        download
        className="flex items-center gap-2 px-5 py-3 bg-muted hover:bg-muted/80 rounded-xl font-medium transition-all duration-200 text-foreground border border-border"
      >
        <FileMusic className="h-5 w-5 text-muted-foreground" />
        <span>下载 MIDI</span>
      </a>

      <a
        href={audioUrl}
        download
        className="flex items-center gap-2 px-5 py-3 bg-gradient-to-r from-primary to-secondary hover:from-secondary hover:to-primary rounded-xl font-medium transition-all duration-200 text-on-primary shadow-lg shadow-primary/20"
      >
        <FileAudio className="h-5 w-5" />
        <span>下载 WAV</span>
      </a>

      <a
        data-testid="composition-export-wav"
        href={audioExportUrl('wav')}
        className="flex items-center gap-2 px-5 py-3 bg-muted hover:bg-muted/80 rounded-xl font-medium transition-all duration-200 text-foreground border border-border"
      >
        <FileAudio className="h-5 w-5 text-muted-foreground" />
        <span>导出 WAV</span>
      </a>

      <a
        data-testid="composition-export-mp3"
        href={audioExportUrl('mp3')}
        className="flex items-center gap-2 px-5 py-3 bg-muted hover:bg-muted/80 rounded-xl font-medium transition-all duration-200 text-foreground border border-border"
      >
        <FileAudio className="h-5 w-5 text-muted-foreground" />
        <span>导出 MP3</span>
      </a>

      <a
        data-testid="composition-editor"
        href={`./?${editorParams}#/workstation`}
        className="flex items-center gap-2 px-5 py-3 bg-muted hover:bg-muted/80 rounded-xl font-medium transition-all duration-200 text-foreground border border-border"
      >
        <Music2 className="h-5 w-5 text-muted-foreground" />
        <span>打开编辑器</span>
      </a>

      <a
        data-testid="composition-numbered-score"
        href={`./?${numberedScoreParams}#/workstation`}
        className="flex items-center gap-2 px-5 py-3 bg-muted hover:bg-muted/80 rounded-xl font-medium transition-all duration-200 text-foreground border border-border"
      >
        <FileMusic className="h-5 w-5 text-muted-foreground" />
        <span>简谱预览</span>
      </a>
    </div>
  )
}
