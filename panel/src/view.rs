//! The window and its graphics. They exist only while the window is open.

use std::sync::Arc;
use std::time::{Duration, Instant};

use winit::event_loop::ActiveEventLoop;
use winit::window::{Icon, Window};

pub const TICK: Duration = Duration::from_secs(1);

pub struct View {
    pub window: Arc<Window>,
    surface: wgpu::Surface<'static>,
    device: wgpu::Device,
    queue: wgpu::Queue,
    config: wgpu::SurfaceConfiguration,
    ctx: egui::Context,
    pub input: egui_winit::State,
    renderer: egui_wgpu::Renderer,
    pending: egui::TexturesDelta,
    pub drawn: Instant,
    pub repaint_at: Option<Instant>,
}

impl Drop for View {
    fn drop(&mut self) {
        self.pending.clear(); // (egui panics if updates are dropped)
    }
}

impl View {
    pub fn new(event_loop: &ActiveEventLoop, title: &str) -> Result<View, String> {
        let icon = image::load_from_memory(include_bytes!("../assets/icon-256.png")).ok().and_then(|i| {
            let i = i.to_rgba8();
            let (w, h) = i.dimensions();
            Icon::from_rgba(i.into_raw(), w, h).ok()
        });
        let attrs = Window::default_attributes()
            .with_title(title)
            .with_window_icon(icon)
            .with_min_inner_size(winit::dpi::LogicalSize::new(640.0, 520.0))
            .with_inner_size(winit::dpi::LogicalSize::new(680.0, 640.0));
        let window = Arc::new(event_loop.create_window(attrs).map_err(|e| e.to_string())?);

        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_with_display_handle_from_env(Box::new(
            event_loop.owned_display_handle(),
        )));
        let surface = instance.create_surface(window.clone()).map_err(|e| e.to_string())?;
        // The strong graphics card: from the power-saving one, a big window came out with black blocks on PCs with both.
        // The second try is Windows' own software drawing, for PCs without a usable graphics card.
        let adapter = [false, true]
            .into_iter()
            .find_map(|software| {
                pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
                    power_preference: wgpu::PowerPreference::HighPerformance,
                    compatible_surface: Some(&surface),
                    force_fallback_adapter: software,
                    apply_limit_buckets: false,
                }))
                .ok()
            })
            .ok_or("no graphics adapter")?;
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            required_limits: adapter.limits(),
            ..Default::default()
        }))
        .map_err(|e| e.to_string())?;
        let caps = surface.get_capabilities(&adapter);
        let format = caps.formats.iter().copied().find(|f| !f.is_srgb()).unwrap_or(caps.formats[0]);
        let size = window.inner_size();
        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format,
            width: size.width.max(1),
            height: size.height.max(1),
            present_mode: wgpu::PresentMode::AutoVsync,
            desired_maximum_frame_latency: 2,
            alpha_mode: caps.alpha_modes[0],
            view_formats: vec![],
            color_space: wgpu::SurfaceColorSpace::Auto,
        };
        surface.configure(&device, &config);

        let ctx = egui::Context::default();
        crate::look::install(&ctx);
        let side = device.limits().max_texture_dimension_2d.min(8192) as usize;
        let input =
            egui_winit::State::new(ctx.clone(), egui::ViewportId::ROOT, &window, Some(window.scale_factor() as f32), None, Some(side));
        let renderer = egui_wgpu::Renderer::new(&device, format, egui_wgpu::RendererOptions::default());
        window.request_redraw();
        Ok(View {
            window,
            surface,
            device,
            queue,
            config,
            ctx,
            input,
            renderer,
            pending: Default::default(),
            drawn: Instant::now(),
            repaint_at: None,
        })
    }

    pub fn resize(&mut self, width: u32, height: u32) {
        if width > 0 && height > 0 {
            (self.config.width, self.config.height) = (width, height);
            self.surface.configure(&self.device, &self.config);
        }
    }

    pub fn frame(&mut self, mut draw: impl FnMut(&mut egui::Ui)) {
        let input = self.input.take_egui_input(&self.window);
        let mut out = self.ctx.clone().run_ui(input, |ui| draw(ui));
        self.pending.append(std::mem::take(&mut out.textures_delta));
        self.input.handle_platform_output(&self.window, out.platform_output);
        let ppp = out.pixels_per_point;
        let shapes = self.ctx.tessellate(out.shapes, ppp);
        let delay = out.viewport_output.get(&egui::ViewportId::ROOT).map_or(TICK, |v| v.repaint_delay);
        self.repaint_at = (delay < TICK).then(|| Instant::now() + delay.max(Duration::from_millis(8)));

        let surface = match self.surface.get_current_texture() {
            wgpu::CurrentSurfaceTexture::Success(t) | wgpu::CurrentSurfaceTexture::Suboptimal(t) => t,
            wgpu::CurrentSurfaceTexture::Outdated | wgpu::CurrentSurfaceTexture::Lost => {
                self.surface.configure(&self.device, &self.config);
                self.window.request_redraw();
                return;
            }
            _ => return,
        };
        let target = surface.texture.create_view(&wgpu::TextureViewDescriptor::default());
        let mut textures = std::mem::take(&mut self.pending);
        for (id, deltas) in textures.set.drain() {
            for delta in &deltas {
                self.renderer.update_texture(&self.device, &self.queue, id, delta);
            }
        }
        let screen = egui_wgpu::ScreenDescriptor { size_in_pixels: [self.config.width, self.config.height], pixels_per_point: ppp };
        let mut encoder = self.device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
        let cmds = self.renderer.update_buffers(&self.device, &self.queue, &mut encoder, &shapes, &screen);
        {
            let mut pass = encoder
                .begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: None,
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: &target,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store },
                    })],
                    depth_stencil_attachment: None,
                    timestamp_writes: None,
                    occlusion_query_set: None,
                    multiview_mask: None,
                })
                .forget_lifetime();
            self.renderer.render(&mut pass, &shapes, &screen);
        }
        self.queue.submit(cmds.into_iter().chain(std::iter::once(encoder.finish())));
        self.window.pre_present_notify();
        self.queue.present(surface);
        for id in textures.free.drain() {
            self.renderer.free_texture(&id);
        }
    }
}
