import { ChangeDetectorRef, Component, HostListener, OnInit, Optional } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { JournalService } from '../../services/journal.service';
import { PhotoService } from '../../services/photo.service';
import { AiReflectionService } from '../../services/ai-reflection.service';
import { SettingsService } from '../../services/settings.service';
import { DialogService } from '../../services/dialog.service';
import { JournalEntry } from '../../models/journal-entry.model';

@Component({
  selector: 'app-entry-detail',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './entry-detail.component.html',
  styleUrls: ['./entry-detail.component.scss']
})
export class EntryDetailComponent implements OnInit {
  entry?: JournalEntry;
  isNew = false;
  content = '';
  photoUrl?: string;
  aiReflection?: string;
  isGeneratingReflection = false;
  showPhotoOptions = false;
  aiReflectionEnabled = true;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private journalService: JournalService,
    private photoService: PhotoService,
    private aiReflectionService: AiReflectionService,
    private settingsService: SettingsService,
    private cdr: ChangeDetectorRef,
    @Optional() private dialogService?: DialogService
  ) {}

  async ngOnInit(): Promise<void> {
    const id = this.route.snapshot.paramMap.get('id');

    // Check AI reflection settings
    const settings = await this.settingsService.getSettings();
    this.aiReflectionEnabled = settings.aiReflectionEnabled;

    if (id === 'new') {
      this.isNew = true;
    } else if (id) {
      this.entry = await this.journalService.getEntryById(id);
      if (this.entry) {
        this.content = this.entry.content;
        this.photoUrl = this.entry.photoUrl;
        this.aiReflection = this.entry.aiReflection;
      } else {
        this.router.navigate(['/']);
        return;
      }
    }

    this.cdr.markForCheck();
  }

  async save(): Promise<void> {
    if (!this.content.trim()) {
      return;
    }

    try {
      if (this.isNew) {
        this.entry = await this.journalService.createEntry(
          this.content,
          this.photoUrl,
          this.aiReflection
        );
      } else if (this.entry) {
        await this.journalService.updateEntry(this.entry.id, {
          content: this.content,
          photoUrl: this.photoUrl,
          aiReflection: this.aiReflection
        });
      }

      this.router.navigate(['/']);
    } catch (error) {
      console.error('Error saving entry:', error);
      await (this.dialogService ?? new DialogService()).alert(
        'Failed to save entry. Please try again.'
      );
    }
  }

  async takePhoto(): Promise<void> {
    this.showPhotoOptions = false;
    const photo = await this.photoService.takePhoto();
    if (photo) {
      this.photoUrl = photo;
      this.cdr.markForCheck();
    }
  }

  async selectPhoto(): Promise<void> {
    this.showPhotoOptions = false;
    const photo = await this.photoService.selectPhoto();
    if (photo) {
      this.photoUrl = photo;
      this.cdr.markForCheck();
    }
  }

  removePhoto(): void {
    this.photoUrl = undefined;
  }

  togglePhotoOptions(): void {
    this.showPhotoOptions = !this.showPhotoOptions;
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.showPhotoOptions) {
      this.showPhotoOptions = false;
      this.cdr.markForCheck();
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event): void {
    if (!this.showPhotoOptions) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target && !target.closest('.photo-actions')) {
      this.showPhotoOptions = false;
      this.cdr.markForCheck();
    }
  }

  async generateReflection(): Promise<void> {
    if (!this.content.trim()) {
      return;
    }

    this.isGeneratingReflection = true;
    this.cdr.markForCheck();

    try {
      const reflection = await this.aiReflectionService.generateReflection(this.content);
      this.aiReflection = reflection;
      if (!this.isNew && this.entry) {
        const updatedEntry = await this.journalService.addAiReflection(this.entry.id, reflection);
        if (updatedEntry) {
          this.entry = updatedEntry;
        }
      }
    } catch (error) {
      console.error('Error generating reflection:', error);
      await (this.dialogService ?? new DialogService()).alert(
        'Failed to generate AI reflection. Using offline mode.'
      );
      // Fallback to mock reflection
      const reflection = this.aiReflectionService.generateMockReflection(this.content);
      this.aiReflection = reflection;
      if (!this.isNew && this.entry) {
        const updatedEntry = await this.journalService.addAiReflection(this.entry.id, reflection);
        if (updatedEntry) {
          this.entry = updatedEntry;
        }
      }
    } finally {
      this.isGeneratingReflection = false;
      this.cdr.markForCheck();
    }
  }

  async deleteEntry(): Promise<void> {
    if (!this.entry) {
      return;
    }

    const confirmed = await (this.dialogService ?? new DialogService()).confirm(
      'Are you sure you want to delete this entry?'
    );
    if (confirmed) {
      await this.journalService.deleteEntry(this.entry.id);
      this.router.navigate(['/']);
    }
  }

  cancel(): void {
    this.router.navigate(['/']);
  }
}
