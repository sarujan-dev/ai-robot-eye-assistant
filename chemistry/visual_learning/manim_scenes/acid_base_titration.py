"""Approved scene: acid–base titration (steps as in templates.TITRATION; HCl and phenolphthalein shown).
Text only, no LaTeX."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from manim import BLUE_B, DOWN, GREY_B, LEFT, PINK, RED, RIGHT, UP, WHITE, Circle, Create, FadeIn, FadeOut, Polygon, Rectangle, Text, VGroup, Write  # noqa: E402

from _steps import StepScene  # noqa: E402


class AcidBaseTitration(StepScene):
    def construct(self):
        self.step("setup")
        burette = Rectangle(width=0.4, height=4, color=GREY_B).shift(UP * 1.2)
        alkali = Rectangle(width=0.36, height=3.8, fill_color=BLUE_B, fill_opacity=0.6, stroke_width=0).align_to(burette, DOWN).shift(UP * 0.02)
        flask = Polygon([-0.25, -1.2, 0], [-0.25, -1.6, 0], [-1.3, -3.0, 0], [1.3, -3.0, 0], [0.25, -1.6, 0], [0.25, -1.2, 0], color=GREY_B)
        liquid = Polygon([-0.9, -2.45, 0], [-1.3, -3.0, 0], [1.3, -3.0, 0], [0.9, -2.45, 0], fill_color=WHITE, fill_opacity=0.15, stroke_width=0)
        labels = VGroup(Text("NaOH(aq)", font_size=24).next_to(burette, RIGHT), Text("HCl(aq) + phenolphthalein", font_size=24).next_to(flask, RIGHT))
        self.play(Create(burette), FadeIn(alkali), Create(flask), FadeIn(liquid), Write(labels), run_time=2.5)
        self.wait(1)

        self.step("add_base")
        drop = Circle(radius=0.07, fill_color=BLUE_B, fill_opacity=1, stroke_width=0).move_to(DOWN * 0.9)
        for _ in range(3):
            self.play(FadeIn(drop), run_time=0.2)
            self.play(drop.animate.shift(DOWN * 1.4), run_time=0.5)
            self.play(FadeOut(drop), run_time=0.1)
            drop.shift(UP * 1.4)
        self.play(alkali.animate.stretch_to_fit_height(2.8).align_to(burette, DOWN), run_time=1.2)

        self.step("neutralise")
        h = VGroup(Circle(radius=0.3, fill_color=RED, fill_opacity=1), Text("H⁺", font_size=22)).shift(LEFT * 4 + UP * 0.5)
        oh = VGroup(Circle(radius=0.35, fill_color=BLUE_B, fill_opacity=1), Text("OH⁻", font_size=22)).shift(LEFT * 2 + UP * 0.5)
        self.play(FadeIn(h), FadeIn(oh), run_time=0.8)
        self.play(h.animate.shift(RIGHT * 0.65), oh.animate.shift(LEFT * 0.65), run_time=1.2)
        water = Text("H₂O", font_size=30).move_to(LEFT * 3 + UP * 0.5)
        self.play(FadeOut(h), FadeOut(oh), FadeIn(water), run_time=0.8)
        self.wait(1)

        self.step("endpoint")
        self.play(liquid.animate.set_fill(PINK, opacity=0.7), run_time=1.5)
        self.play(Write(Text("end point: permanent pale pink", font_size=24).shift(DOWN * 3.5)), run_time=1.2)
        self.wait(0.8)

        self.step("result")
        self.play(Write(Text("volume used = final reading − first reading", font_size=24).shift(UP * 3.5)), run_time=1.5)
        self.play(Write(Text("HCl + NaOH → NaCl + H₂O", font_size=34).shift(RIGHT * 3.2 + UP * 1.5)), run_time=1.5)
        self.wait(1.5)
